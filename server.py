"""
Bus Tracking System — Main Server
Flask + Socket.IO powered real-time bus tracking application.
"""

import json
import math
import time
import random
import threading
from datetime import datetime
from flask import Flask, render_template, request, jsonify, send_from_directory
from flask_socketio import SocketIO, emit
from flask_cors import CORS

app = Flask(__name__, static_folder='public', template_folder='public/pages')
app.config['SECRET_KEY'] = 'bus-tracker-secret-key-2024'
CORS(app)
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='threading')

# ─── In-Memory Database ────────────────────────────────────────────────────────

# Sample routes with real-world coordinates (Delhi, India area)
routes_db = {
    "R001": {
        "id": "R001",
        "name": "Downtown Express",
        "color": "#6C5CE7",
        "stops": [
            {"name": "Central Station", "lat": 28.6139, "lng": 77.2090, "order": 1},
            {"name": "City Mall", "lat": 28.6280, "lng": 77.2190, "order": 2},
            {"name": "Tech Park", "lat": 28.6350, "lng": 77.2280, "order": 3},
            {"name": "University", "lat": 28.6450, "lng": 77.2100, "order": 4},
            {"name": "North Terminal", "lat": 28.6580, "lng": 77.2150, "order": 5},
        ]
    },
    "R002": {
        "id": "R002",
        "name": "Airport Shuttle",
        "color": "#00B894",
        "stops": [
            {"name": "Airport T1", "lat": 28.5562, "lng": 77.0999, "order": 1},
            {"name": "Aerocity", "lat": 28.5570, "lng": 77.1200, "order": 2},
            {"name": "South Gate", "lat": 28.5700, "lng": 77.1500, "order": 3},
            {"name": "Metro Hub", "lat": 28.5900, "lng": 77.1700, "order": 4},
            {"name": "City Center", "lat": 28.6100, "lng": 77.2000, "order": 5},
        ]
    },
    "R003": {
        "id": "R003",
        "name": "Ring Road Circular",
        "color": "#E17055",
        "stops": [
            {"name": "East Gate", "lat": 28.6200, "lng": 77.2500, "order": 1},
            {"name": "Stadium", "lat": 28.6100, "lng": 77.2370, "order": 2},
            {"name": "Market Square", "lat": 28.5980, "lng": 77.2200, "order": 3},
            {"name": "Hospital", "lat": 28.5850, "lng": 77.2100, "order": 4},
            {"name": "West Park", "lat": 28.5950, "lng": 77.1950, "order": 5},
        ]
    }
}

buses_db = {
    "BUS101": {
        "id": "BUS101",
        "number": "DL-01-AB-1234",
        "driver_name": "Rajesh Kumar",
        "route_id": "R001",
        "status": "active",
        "capacity": 50,
        "passengers": 32,
        "lat": 28.6139,
        "lng": 77.2090,
        "speed": 0,
        "heading": 0,
        "last_updated": time.time(),
    },
    "BUS102": {
        "id": "BUS102",
        "number": "DL-01-CD-5678",
        "driver_name": "Amit Singh",
        "route_id": "R002",
        "status": "active",
        "capacity": 45,
        "passengers": 18,
        "lat": 28.5562,
        "lng": 77.0999,
        "speed": 0,
        "heading": 0,
        "last_updated": time.time(),
    },
    "BUS103": {
        "id": "BUS103",
        "number": "DL-01-EF-9012",
        "driver_name": "Priya Sharma",
        "route_id": "R003",
        "status": "active",
        "capacity": 55,
        "passengers": 41,
        "lat": 28.6200,
        "lng": 77.2500,
        "speed": 0,
        "heading": 0,
        "last_updated": time.time(),
    },
    "BUS104": {
        "id": "BUS104",
        "number": "DL-01-GH-3456",
        "driver_name": "Vikram Patel",
        "route_id": "R001",
        "status": "inactive",
        "capacity": 50,
        "passengers": 0,
        "lat": 28.6300,
        "lng": 77.2150,
        "speed": 0,
        "heading": 0,
        "last_updated": time.time(),
    },
    "BUS105": {
        "id": "BUS105",
        "number": "DL-01-IJ-7890",
        "driver_name": "Sunita Devi",
        "route_id": "R002",
        "status": "active",
        "capacity": 45,
        "passengers": 27,
        "lat": 28.5700,
        "lng": 77.1500,
        "speed": 0,
        "heading": 0,
        "last_updated": time.time(),
    }
}

location_history = []  # List of {bus_id, lat, lng, speed, timestamp}
alerts_db = []  # List of alert objects

# ─── Helper Functions ──────────────────────────────────────────────────────────

def haversine(lat1, lng1, lat2, lng2):
    """Calculate distance between two GPS coordinates in km."""
    R = 6371  # Earth radius in km
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (math.sin(d_lat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(d_lng / 2) ** 2)
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return R * c


def calculate_bearing(lat1, lng1, lat2, lng2):
    """Calculate bearing between two points."""
    d_lng = math.radians(lng2 - lng1)
    lat1_r = math.radians(lat1)
    lat2_r = math.radians(lat2)
    x = math.sin(d_lng) * math.cos(lat2_r)
    y = (math.cos(lat1_r) * math.sin(lat2_r) -
         math.sin(lat1_r) * math.cos(lat2_r) * math.cos(d_lng))
    bearing = math.degrees(math.atan2(x, y))
    return (bearing + 360) % 360


def calculate_eta(bus_id):
    """Calculate ETA to the next stop for a given bus."""
    bus = buses_db.get(bus_id)
    if not bus or bus['status'] != 'active':
        return None

    route = routes_db.get(bus['route_id'])
    if not route:
        return None

    # Find the nearest upcoming stop
    min_dist = float('inf')
    next_stop = None

    for stop in route['stops']:
        dist = haversine(bus['lat'], bus['lng'], stop['lat'], stop['lng'])
        if dist < min_dist and dist > 0.05:  # at least 50m away
            min_dist = dist
            next_stop = stop

    if not next_stop or bus['speed'] < 1:
        return {"stop": next_stop['name'] if next_stop else "Unknown", "eta_minutes": None, "distance_km": round(min_dist, 2) if next_stop else None}

    eta_hours = min_dist / bus['speed']
    eta_minutes = round(eta_hours * 60, 1)

    return {
        "stop": next_stop['name'],
        "eta_minutes": eta_minutes,
        "distance_km": round(min_dist, 2)
    }


# ─── GPS Simulator ─────────────────────────────────────────────────────────────

class GPSSimulator:
    """Simulates bus movement along defined routes."""

    def __init__(self):
        self.running = False
        self.bus_progress = {}  # bus_id -> {segment_idx, t}

    def start(self):
        self.running = True
        for bus_id, bus in buses_db.items():
            if bus['status'] == 'active':
                self.bus_progress[bus_id] = {
                    'segment_idx': random.randint(0, 3),
                    't': random.random(),
                    'direction': 1
                }
        thread = threading.Thread(target=self._run, daemon=True)
        thread.start()

    def _run(self):
        while self.running:
            self._update_all_buses()
            time.sleep(2)  # Update every 2 seconds

    def _update_all_buses(self):
        for bus_id, bus in buses_db.items():
            if bus['status'] != 'active' or bus_id not in self.bus_progress:
                continue

            route = routes_db.get(bus['route_id'])
            if not route:
                continue

            stops = route['stops']
            progress = self.bus_progress[bus_id]
            seg_idx = progress['segment_idx']
            direction = progress['direction']

            # Current segment
            start_stop = stops[seg_idx]
            end_idx = seg_idx + direction
            if end_idx >= len(stops) or end_idx < 0:
                progress['direction'] *= -1
                direction = progress['direction']
                end_idx = seg_idx + direction

            end_stop = stops[end_idx]

            # Advance t
            speed_factor = random.uniform(0.005, 0.02)
            progress['t'] += speed_factor

            if progress['t'] >= 1.0:
                progress['t'] = 0.0
                progress['segment_idx'] = end_idx
                # At a stop — maybe simulate passenger change
                bus['passengers'] = max(0, min(bus['capacity'],
                    bus['passengers'] + random.randint(-8, 10)))

            # Interpolate position with slight jitter for realism
            t = progress['t']
            new_lat = start_stop['lat'] + (end_stop['lat'] - start_stop['lat']) * t + random.uniform(-0.0002, 0.0002)
            new_lng = start_stop['lng'] + (end_stop['lng'] - start_stop['lng']) * t + random.uniform(-0.0002, 0.0002)

            # Calculate speed (km/h) — simulated
            dist = haversine(bus['lat'], bus['lng'], new_lat, new_lng)
            speed = round(dist / (2 / 3600), 1)  # km per 2-second interval
            speed = min(speed, 65)  # Max realistic bus speed
            if speed < 2:
                speed = random.uniform(15, 45)

            bearing = calculate_bearing(bus['lat'], bus['lng'], new_lat, new_lng)

            # Update bus state
            bus['lat'] = round(new_lat, 6)
            bus['lng'] = round(new_lng, 6)
            bus['speed'] = round(speed, 1)
            bus['heading'] = round(bearing, 1)
            bus['last_updated'] = time.time()

            # Store in history (keep last 1000 entries)
            location_history.append({
                'bus_id': bus_id,
                'lat': bus['lat'],
                'lng': bus['lng'],
                'speed': bus['speed'],
                'timestamp': bus['last_updated']
            })
            if len(location_history) > 1000:
                del location_history[:100]

            # Random alerts
            if random.random() < 0.002:
                alert = {
                    'id': f"ALT-{int(time.time() * 1000)}",
                    'bus_id': bus_id,
                    'type': random.choice(['delay', 'speed', 'deviation', 'maintenance']),
                    'message': random.choice([
                        f"Bus {bus['number']} is running behind schedule",
                        f"Speed alert for bus {bus['number']}: {bus['speed']} km/h",
                        f"Bus {bus['number']} has deviated from route",
                        f"Maintenance reminder for bus {bus['number']}",
                    ]),
                    'timestamp': time.time(),
                    'severity': random.choice(['low', 'medium', 'high'])
                }
                alerts_db.append(alert)
                if len(alerts_db) > 50:
                    del alerts_db[:10]

        # Emit real-time update
        all_buses_data = []
        for bus_id, bus in buses_db.items():
            eta = calculate_eta(bus_id)
            all_buses_data.append({**bus, 'eta': eta, 'route_name': routes_db.get(bus['route_id'], {}).get('name', ''), 'route_color': routes_db.get(bus['route_id'], {}).get('color', '#999')})

        socketio.emit('bus_update', {'buses': all_buses_data, 'timestamp': time.time()})


gps_simulator = GPSSimulator()

# ─── Page Routes ───────────────────────────────────────────────────────────────

@app.route('/')
def index():
    return send_from_directory('public/pages', 'index.html')

@app.route('/dashboard')
def dashboard():
    return send_from_directory('public/pages', 'dashboard.html')

@app.route('/public/<path:filename>')
def serve_static(filename):
    return send_from_directory('public', filename)

# ─── REST API Routes ──────────────────────────────────────────────────────────

@app.route('/api/buses', methods=['GET'])
def get_buses():
    result = []
    for bus_id, bus in buses_db.items():
        eta = calculate_eta(bus_id)
        route = routes_db.get(bus['route_id'], {})
        result.append({
            **bus,
            'eta': eta,
            'route_name': route.get('name', ''),
            'route_color': route.get('color', '#999')
        })
    return jsonify(result)


@app.route('/api/buses/<bus_id>', methods=['GET'])
def get_bus(bus_id):
    bus = buses_db.get(bus_id)
    if not bus:
        return jsonify({'error': 'Bus not found'}), 404
    eta = calculate_eta(bus_id)
    route = routes_db.get(bus['route_id'], {})
    return jsonify({**bus, 'eta': eta, 'route_name': route.get('name', ''), 'route_color': route.get('color', '#999')})


@app.route('/api/buses', methods=['POST'])
def add_bus():
    data = request.json
    bus_id = data.get('id', f"BUS{random.randint(200,999)}")
    buses_db[bus_id] = {
        'id': bus_id,
        'number': data.get('number', 'UNKNOWN'),
        'driver_name': data.get('driver_name', 'Unknown Driver'),
        'route_id': data.get('route_id', 'R001'),
        'status': data.get('status', 'inactive'),
        'capacity': data.get('capacity', 50),
        'passengers': 0,
        'lat': routes_db.get(data.get('route_id', 'R001'), {}).get('stops', [{}])[0].get('lat', 28.6139),
        'lng': routes_db.get(data.get('route_id', 'R001'), {}).get('stops', [{}])[0].get('lng', 77.2090),
        'speed': 0,
        'heading': 0,
        'last_updated': time.time(),
    }
    return jsonify(buses_db[bus_id]), 201


@app.route('/api/buses/<bus_id>', methods=['PUT'])
def update_bus(bus_id):
    if bus_id not in buses_db:
        return jsonify({'error': 'Bus not found'}), 404
    data = request.json
    for key in ['number', 'driver_name', 'route_id', 'status', 'capacity']:
        if key in data:
            buses_db[bus_id][key] = data[key]
    # If activating a bus, add it to simulator
    if data.get('status') == 'active' and bus_id not in gps_simulator.bus_progress:
        gps_simulator.bus_progress[bus_id] = {'segment_idx': 0, 't': 0.0, 'direction': 1}
    return jsonify(buses_db[bus_id])


@app.route('/api/buses/<bus_id>', methods=['DELETE'])
def delete_bus(bus_id):
    if bus_id not in buses_db:
        return jsonify({'error': 'Bus not found'}), 404
    del buses_db[bus_id]
    if bus_id in gps_simulator.bus_progress:
        del gps_simulator.bus_progress[bus_id]
    return jsonify({'message': 'Bus deleted'})


@app.route('/api/routes', methods=['GET'])
def get_routes():
    return jsonify(list(routes_db.values()))


@app.route('/api/routes/<route_id>', methods=['GET'])
def get_route(route_id):
    route = routes_db.get(route_id)
    if not route:
        return jsonify({'error': 'Route not found'}), 404
    return jsonify(route)


@app.route('/api/routes', methods=['POST'])
def add_route():
    data = request.json
    route_id = data.get('id', f"R{random.randint(100,999)}")
    routes_db[route_id] = {
        'id': route_id,
        'name': data.get('name', 'New Route'),
        'color': data.get('color', '#6C5CE7'),
        'stops': data.get('stops', [])
    }
    return jsonify(routes_db[route_id]), 201


@app.route('/api/location-update', methods=['POST'])
def location_update():
    """Receive GPS location update from a bus device."""
    data = request.json
    bus_id = data.get('bus_id')
    if bus_id and bus_id in buses_db:
        buses_db[bus_id]['lat'] = data.get('lat', buses_db[bus_id]['lat'])
        buses_db[bus_id]['lng'] = data.get('lng', buses_db[bus_id]['lng'])
        buses_db[bus_id]['speed'] = data.get('speed', 0)
        buses_db[bus_id]['last_updated'] = data.get('timestamp', time.time())
        return jsonify({'status': 'ok'})
    return jsonify({'error': 'Invalid bus_id'}), 400


@app.route('/api/stats', methods=['GET'])
def get_stats():
    active = sum(1 for b in buses_db.values() if b['status'] == 'active')
    total_passengers = sum(b['passengers'] for b in buses_db.values() if b['status'] == 'active')
    avg_speed = 0
    active_buses = [b for b in buses_db.values() if b['status'] == 'active' and b['speed'] > 0]
    if active_buses:
        avg_speed = round(sum(b['speed'] for b in active_buses) / len(active_buses), 1)
    return jsonify({
        'total_buses': len(buses_db),
        'active_buses': active,
        'total_routes': len(routes_db),
        'total_passengers': total_passengers,
        'avg_speed': avg_speed,
        'total_alerts': len(alerts_db),
        'recent_alerts': alerts_db[-5:] if alerts_db else []
    })


@app.route('/api/alerts', methods=['GET'])
def get_alerts():
    return jsonify(alerts_db[-20:])


# ─── Socket.IO Events ─────────────────────────────────────────────────────────

@socketio.on('connect')
def handle_connect():
    print(f"[CONN] Client connected: {request.sid}")
    # Send initial bus data
    result = []
    for bus_id, bus in buses_db.items():
        eta = calculate_eta(bus_id)
        route = routes_db.get(bus['route_id'], {})
        result.append({**bus, 'eta': eta, 'route_name': route.get('name', ''), 'route_color': route.get('color', '#999')})
    emit('bus_update', {'buses': result, 'timestamp': time.time()})


@socketio.on('disconnect')
def handle_disconnect():
    print(f"[DISC] Client disconnected: {request.sid}")


@socketio.on('request_bus_details')
def handle_bus_details(data):
    bus_id = data.get('bus_id')
    bus = buses_db.get(bus_id)
    if bus:
        eta = calculate_eta(bus_id)
        route = routes_db.get(bus['route_id'], {})
        emit('bus_details', {**bus, 'eta': eta, 'route': route})


# ─── Start Server ─────────────────────────────────────────────────────────────

if __name__ == '__main__':
    print("=" * 60)
    print("[BUS] Bus Tracking System -- Starting Server")
    print("=" * 60)
    print(f"[WEB]  Tracker:   http://localhost:5000")
    print(f"[DASH] Dashboard: http://localhost:5000/dashboard")
    print(f"[API]  API:       http://localhost:5000/api/buses")
    print("=" * 60)

    # Start the GPS simulator
    gps_simulator.start()
    print("[GPS] GPS Simulator started -- buses are moving!")

    socketio.run(app, host='0.0.0.0', port=5000, debug=False, allow_unsafe_werkzeug=True)
