/**
 * Bus Tracker — Live Map & Sidebar Logic
 * Handles real-time bus tracking via Socket.IO + Leaflet map rendering.
 */

(function () {
    'use strict';

    // ─── State ────────────────────────────────────────────
    let map;
    let busMarkers = {};      // bus_id -> L.marker
    let routePolylines = {};  // route_id -> L.polyline
    let stopMarkers = [];     // L.marker array
    let selectedBusId = null;
    let buses = [];
    let routes = [];
    let currentFilter = 'all';
    let searchQuery = '';
    let socket;

    // ─── Map Initialization ──────────────────────────────
    function initMap() {
        map = L.map('map', {
            center: [28.6139, 77.2090],
            zoom: 13,
            zoomControl: true,
            attributionControl: true
        });

        // Dark tile layer
        L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
            attribution: '&copy; <a href="https://carto.com/">CARTO</a> &copy; <a href="https://osm.org/copyright">OSM</a>',
            maxZoom: 19,
            subdomains: 'abcd'
        }).addTo(map);
    }

    // ─── Create Bus Marker ───────────────────────────────
    function createBusIcon(color) {
        return L.divIcon({
            className: 'bus-marker',
            html: `<div class="bus-marker-inner" style="background: ${color}; border-color: ${color};">
                        <span style="filter: brightness(0) invert(1); font-size: 16px;">🚌</span>
                   </div>`,
            iconSize: [40, 40],
            iconAnchor: [20, 20],
            popupAnchor: [0, -24]
        });
    }

    function createStopIcon(color) {
        return L.divIcon({
            className: 'bus-marker',
            html: `<div class="stop-marker" style="background: ${color};"></div>`,
            iconSize: [14, 14],
            iconAnchor: [7, 7],
            popupAnchor: [0, -10]
        });
    }

    // ─── Update Map Markers ──────────────────────────────
    function updateMapMarkers(busData) {
        busData.forEach(bus => {
            const color = bus.route_color || '#6C5CE7';

            if (busMarkers[bus.id]) {
                // Smooth move to new position
                busMarkers[bus.id].setLatLng([bus.lat, bus.lng]);
                busMarkers[bus.id].setIcon(createBusIcon(color));
            } else {
                // Create new marker
                const marker = L.marker([bus.lat, bus.lng], {
                    icon: createBusIcon(color),
                    title: bus.number
                }).addTo(map);

                marker.on('click', () => selectBus(bus.id));
                busMarkers[bus.id] = marker;
            }

            // Update popup content
            const etaText = bus.eta && bus.eta.eta_minutes
                ? `⏱️ ${bus.eta.eta_minutes} min to ${bus.eta.stop}`
                : bus.eta && bus.eta.stop
                    ? `📍 Near ${bus.eta.stop}`
                    : 'Calculating...';

            busMarkers[bus.id].bindPopup(`
                <div class="bus-popup">
                    <h4>
                        <span style="color: ${color};">●</span>
                        ${bus.number}
                    </h4>
                    <div class="popup-info">
                        <span class="label">Driver</span>
                        <span class="value">${bus.driver_name}</span>
                        <span class="label">Route</span>
                        <span class="value">${bus.route_name}</span>
                        <span class="label">Speed</span>
                        <span class="value">${bus.speed} km/h</span>
                        <span class="label">Passengers</span>
                        <span class="value">${bus.passengers}/${bus.capacity}</span>
                    </div>
                    <div class="popup-eta">${etaText}</div>
                </div>
            `);
        });

        // Remove markers for buses no longer in data
        const currentIds = new Set(busData.map(b => b.id));
        Object.keys(busMarkers).forEach(id => {
            if (!currentIds.has(id)) {
                map.removeLayer(busMarkers[id]);
                delete busMarkers[id];
            }
        });
    }

    // ─── Draw Route Lines & Stops ────────────────────────
    function drawRoutes(routeData) {
        // Remove existing
        Object.values(routePolylines).forEach(p => map.removeLayer(p));
        stopMarkers.forEach(m => map.removeLayer(m));
        routePolylines = {};
        stopMarkers = [];

        routeData.forEach(route => {
            const coords = route.stops.map(s => [s.lat, s.lng]);
            const color = route.color || '#6C5CE7';

            // Polyline
            const polyline = L.polyline(coords, {
                color: color,
                weight: 3,
                opacity: 0.5,
                dashArray: '8, 8'
            }).addTo(map);
            routePolylines[route.id] = polyline;

            // Stop markers
            route.stops.forEach(stop => {
                const marker = L.marker([stop.lat, stop.lng], {
                    icon: createStopIcon(color)
                }).addTo(map);

                marker.bindPopup(`
                    <div class="bus-popup">
                        <h4><span style="color: ${color};">●</span> ${stop.name}</h4>
                        <div class="popup-info">
                            <span class="label">Route</span>
                            <span class="value">${route.name}</span>
                            <span class="label">Stop #</span>
                            <span class="value">${stop.order}</span>
                        </div>
                    </div>
                `);
                stopMarkers.push(marker);
            });
        });
    }

    // ─── Sidebar Bus List ────────────────────────────────
    function renderBusList(busData) {
        const container = document.getElementById('bus-list');
        const filtered = busData.filter(bus => {
            // Filter
            if (currentFilter === 'active' && bus.status !== 'active') return false;
            if (currentFilter === 'inactive' && bus.status !== 'inactive') return false;
            // Search
            if (searchQuery) {
                const q = searchQuery.toLowerCase();
                return (
                    bus.id.toLowerCase().includes(q) ||
                    bus.number.toLowerCase().includes(q) ||
                    bus.driver_name.toLowerCase().includes(q) ||
                    (bus.route_name || '').toLowerCase().includes(q)
                );
            }
            return true;
        });

        if (filtered.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">🔍</div>
                    <p>No buses found</p>
                </div>`;
            return;
        }

        container.innerHTML = filtered.map((bus, idx) => {
            const color = bus.route_color || '#6C5CE7';
            const isSelected = bus.id === selectedBusId;
            const etaText = bus.eta && bus.eta.eta_minutes
                ? `⏱️ ${bus.eta.eta_minutes} min → ${bus.eta.stop}`
                : bus.eta && bus.eta.stop
                    ? `📍 Near ${bus.eta.stop}`
                    : '';

            const capacityPercent = bus.capacity > 0 ? Math.round((bus.passengers / bus.capacity) * 100) : 0;
            const capacityColor = capacityPercent > 80 ? 'var(--accent-danger)' :
                capacityPercent > 50 ? 'var(--accent-warning)' : 'var(--accent-secondary)';

            return `
                <div class="bus-card ${isSelected ? 'selected' : ''} animate-slide-in"
                     style="animation-delay: ${idx * 0.05}s; --route-color: ${color};"
                     onclick="window.trackerSelectBus('${bus.id}')"
                     id="bus-card-${bus.id}">
                    <div style="position: absolute; top: 0; left: 0; width: 4px; height: 100%; background: ${color}; border-radius: 4px 0 0 4px;"></div>
                    <div class="bus-card-header">
                        <div class="bus-card-title">
                            <span class="bus-id">${bus.id}</span>
                            <span class="bus-number">${bus.number}</span>
                        </div>
                        <span class="bus-status ${bus.status}">
                            <span style="width:6px;height:6px;border-radius:50%;background:currentColor;"></span>
                            ${bus.status}
                        </span>
                    </div>
                    <div class="bus-card-body">
                        <div class="bus-info-item">
                            <span class="label">👤</span>
                            <span class="value">${bus.driver_name}</span>
                        </div>
                        <div class="bus-info-item">
                            <span class="label">⚡</span>
                            <span class="value">${bus.speed} km/h</span>
                        </div>
                        <div class="bus-info-item">
                            <span class="bus-route-badge" style="background: ${color}22; color: ${color};">${bus.route_name || 'N/A'}</span>
                        </div>
                        <div class="bus-info-item">
                            <span class="label">👥</span>
                            <span class="value">${bus.passengers}/${bus.capacity}</span>
                        </div>
                    </div>
                    <div class="capacity-bar">
                        <div class="capacity-bar-fill" style="width: ${capacityPercent}%; background: ${capacityColor};"></div>
                    </div>
                    ${etaText ? `<div class="bus-eta">${etaText}</div>` : ''}
                </div>
            `;
        }).join('');
    }

    // ─── Select Bus ──────────────────────────────────────
    function selectBus(busId) {
        selectedBusId = busId;
        const bus = buses.find(b => b.id === busId);
        if (bus && map) {
            map.setView([bus.lat, bus.lng], 15, { animate: true, duration: 0.5 });
            if (busMarkers[busId]) {
                busMarkers[busId].openPopup();
            }
        }
        renderBusList(buses);
    }
    window.trackerSelectBus = selectBus;

    // ─── Update Overlay Stats ────────────────────────────
    function updateOverlayStats(busData) {
        const active = busData.filter(b => b.status === 'active');
        const totalPassengers = active.reduce((sum, b) => sum + (b.passengers || 0), 0);
        const speeds = active.filter(b => b.speed > 0).map(b => b.speed);
        const avgSpeed = speeds.length > 0 ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : 0;

        document.getElementById('overlay-active').textContent = active.length;
        document.getElementById('overlay-passengers').textContent = totalPassengers;
        document.getElementById('overlay-speed').textContent = avgSpeed;
    }

    // ─── Socket.IO Connection ────────────────────────────
    function initSocket() {
        socket = io(window.location.origin, {
            transports: ['websocket', 'polling']
        });

        socket.on('connect', () => {
            console.log('🟢 Connected to server');
            updateConnectionStatus(true);
        });

        socket.on('disconnect', () => {
            console.log('🔴 Disconnected from server');
            updateConnectionStatus(false);
        });

        socket.on('bus_update', (data) => {
            buses = data.buses || [];
            updateMapMarkers(buses.filter(b => b.status === 'active'));
            renderBusList(buses);
            updateOverlayStats(buses);
        });
    }

    function updateConnectionStatus(connected) {
        const dot = document.getElementById('status-dot');
        const text = document.getElementById('status-text');
        const indicator = document.getElementById('connection-indicator');

        if (connected) {
            dot.style.background = 'var(--accent-secondary)';
            text.textContent = 'Live • Real-Time';
            indicator.className = 'connection-indicator connected';
            indicator.querySelector('span').textContent = 'Live';
        } else {
            dot.style.background = 'var(--accent-danger)';
            text.textContent = 'Reconnecting...';
            indicator.className = 'connection-indicator disconnected';
            indicator.querySelector('span').textContent = 'Offline';
        }
    }

    // ─── Fetch Initial Routes ────────────────────────────
    async function fetchRoutes() {
        try {
            const res = await fetch('/api/routes');
            routes = await res.json();
            drawRoutes(routes);
        } catch (err) {
            console.error('Failed to fetch routes:', err);
        }
    }

    // ─── Event Listeners ─────────────────────────────────
    function bindEvents() {
        // Search
        document.getElementById('bus-search').addEventListener('input', (e) => {
            searchQuery = e.target.value;
            renderBusList(buses);
        });

        // Filter tabs
        document.querySelectorAll('.filter-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                currentFilter = tab.dataset.filter;
                renderBusList(buses);
            });
        });
    }

    // ─── Initialize ──────────────────────────────────────
    function init() {
        initMap();
        fetchRoutes();
        initSocket();
        bindEvents();
    }

    // Start when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
