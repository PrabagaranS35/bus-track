/**
 * Bus Tracker — Admin Dashboard Logic
 * Fleet management, alerts, routes, and real-time stats.
 */

(function () {
    'use strict';

    // ─── State ────────────────────────────────────────────
    let socket;
    let buses = [];
    let routes = [];
    let stats = {};

    // ─── Socket.IO Connection ────────────────────────────
    function initSocket() {
        socket = io(window.location.origin, {
            transports: ['websocket', 'polling']
        });

        socket.on('connect', () => {
            console.log('🟢 Dashboard connected');
            updateConnectionStatus(true);
        });

        socket.on('disconnect', () => {
            console.log('🔴 Dashboard disconnected');
            updateConnectionStatus(false);
        });

        socket.on('bus_update', (data) => {
            buses = data.buses || [];
            renderBusTable(buses);
            updateLiveStats(buses);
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

    // ─── Fetch Data ──────────────────────────────────────
    async function fetchStats() {
        try {
            const res = await fetch('/api/stats');
            stats = await res.json();
            renderStats(stats);
            renderAlerts(stats.recent_alerts || []);
        } catch (err) {
            console.error('Failed to fetch stats:', err);
        }
    }

    async function fetchRoutes() {
        try {
            const res = await fetch('/api/routes');
            routes = await res.json();
            renderRoutes(routes);
            populateRouteSelects(routes);
        } catch (err) {
            console.error('Failed to fetch routes:', err);
        }
    }

    async function fetchAlerts() {
        try {
            const res = await fetch('/api/alerts');
            const alerts = await res.json();
            renderAlerts(alerts);
        } catch (err) {
            console.error('Failed to fetch alerts:', err);
        }
    }

    // ─── Render Stats ────────────────────────────────────
    function renderStats(s) {
        document.getElementById('stat-total-buses').textContent = s.total_buses || 0;
        document.getElementById('stat-active-buses').textContent = s.active_buses || 0;
        document.getElementById('stat-total-routes').textContent = s.total_routes || 0;
        document.getElementById('stat-passengers').textContent = s.total_passengers || 0;
        document.getElementById('stat-avg-speed').textContent = s.avg_speed || 0;
        document.getElementById('stat-alerts').textContent = s.total_alerts || 0;
    }

    function updateLiveStats(busData) {
        const active = busData.filter(b => b.status === 'active');
        const totalPassengers = active.reduce((sum, b) => sum + (b.passengers || 0), 0);
        const speeds = active.filter(b => b.speed > 0).map(b => b.speed);
        const avgSpeed = speeds.length > 0 ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : 0;

        document.getElementById('stat-total-buses').textContent = busData.length;
        document.getElementById('stat-active-buses').textContent = active.length;
        document.getElementById('stat-passengers').textContent = totalPassengers;
        document.getElementById('stat-avg-speed').textContent = avgSpeed;
    }

    // ─── Render Bus Table ────────────────────────────────
    function renderBusTable(busData) {
        const tbody = document.getElementById('buses-table-body');

        if (busData.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8"><div class="empty-state"><div class="empty-icon">🚌</div><p>No buses in fleet</p></div></td></tr>`;
            return;
        }

        tbody.innerHTML = busData.map(bus => {
            const color = bus.route_color || '#6C5CE7';
            const initials = bus.driver_name.split(' ').map(n => n[0]).join('').toUpperCase();
            const etaText = bus.eta && bus.eta.eta_minutes
                ? `${bus.eta.eta_minutes} min`
                : bus.eta && bus.eta.stop ? `Near ${bus.eta.stop}` : '—';
            const capacityPercent = bus.capacity > 0 ? Math.round((bus.passengers / bus.capacity) * 100) : 0;

            return `
                <tr>
                    <td>
                        <div style="font-weight: 600;">${bus.id}</div>
                        <div style="font-size: 0.7rem; color: var(--text-muted); font-family: var(--font-mono);">${bus.number}</div>
                    </td>
                    <td>
                        <div class="driver-cell">
                            <div class="driver-avatar">${initials}</div>
                            <span>${bus.driver_name}</span>
                        </div>
                    </td>
                    <td>
                        <span class="bus-route-badge" style="background: ${color}22; color: ${color};">${bus.route_name || 'N/A'}</span>
                    </td>
                    <td>
                        <span class="bus-status ${bus.status}">
                            <span style="width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block;"></span>
                            ${bus.status}
                        </span>
                    </td>
                    <td style="font-weight: 500;">${bus.speed} km/h</td>
                    <td>
                        <div style="display:flex;align-items:center;gap:8px;">
                            <span>${bus.passengers}/${bus.capacity}</span>
                            <div class="capacity-bar" style="width:60px;">
                                <div class="capacity-bar-fill" style="width:${capacityPercent}%;background:${capacityPercent > 80 ? 'var(--accent-danger)' : capacityPercent > 50 ? 'var(--accent-warning)' : 'var(--accent-secondary)'};"></div>
                            </div>
                        </div>
                    </td>
                    <td style="color: var(--accent-warning); font-weight: 500; font-size: 0.8rem;">${etaText}</td>
                    <td>
                        <div class="table-actions">
                            <button onclick="window.dashEditBus('${bus.id}')" title="Edit">✏️</button>
                            <button onclick="window.dashToggleBus('${bus.id}', '${bus.status}')" title="Toggle Status">${bus.status === 'active' ? '⏸️' : '▶️'}</button>
                            <button class="danger" onclick="window.dashDeleteBus('${bus.id}')" title="Delete">🗑️</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    // ─── Render Routes ───────────────────────────────────
    function renderRoutes(routeData) {
        const container = document.getElementById('route-legend');
        container.innerHTML = routeData.map(route => `
            <div class="route-legend-item">
                <div class="route-color-dot" style="background: ${route.color};"></div>
                <span class="route-legend-name">${route.name}</span>
                <span class="route-legend-stops">${route.stops.length} stops</span>
            </div>
        `).join('');
    }

    // ─── Render Alerts ───────────────────────────────────
    function renderAlerts(alertData) {
        const container = document.getElementById('alerts-list');
        const countEl = document.getElementById('alerts-count');

        countEl.textContent = `${alertData.length} Alerts`;

        if (alertData.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-icon">✅</div>
                    <p>No alerts — everything is running smoothly!</p>
                </div>`;
            return;
        }

        container.innerHTML = alertData.reverse().map(alert => {
            const timeAgo = getTimeAgo(alert.timestamp);
            const typeIcons = { delay: '🕐', speed: '⚡', deviation: '↪️', maintenance: '🔧' };

            return `
                <div class="alert-item">
                    <div class="alert-dot ${alert.severity}"></div>
                    <div class="alert-content">
                        <div class="alert-message">${typeIcons[alert.type] || '⚠️'} ${alert.message}</div>
                        <div class="alert-time">${timeAgo}</div>
                    </div>
                </div>
            `;
        }).join('');
    }

    // ─── Time Ago Helper ─────────────────────────────────
    function getTimeAgo(timestamp) {
        const seconds = Math.floor(Date.now() / 1000 - timestamp);
        if (seconds < 60) return 'just now';
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return `${minutes}m ago`;
        const hours = Math.floor(minutes / 60);
        return `${hours}h ago`;
    }

    // ─── Populate Route Selects ──────────────────────────
    function populateRouteSelects(routeData) {
        const selects = ['route-select', 'edit-route-select'];
        selects.forEach(selectId => {
            const sel = document.getElementById(selectId);
            if (!sel) return;
            sel.innerHTML = routeData.map(r =>
                `<option value="${r.id}">${r.name}</option>`
            ).join('');
        });
    }

    // ─── Add Bus Modal ───────────────────────────────────
    window.openAddBusModal = function () {
        document.getElementById('add-bus-modal').classList.add('show');
    };

    window.closeAddBusModal = function () {
        document.getElementById('add-bus-modal').classList.remove('show');
        document.getElementById('add-bus-form').reset();
    };

    window.submitAddBus = async function (e) {
        e.preventDefault();

        const data = {
            id: document.getElementById('bus-id-input').value.trim(),
            number: document.getElementById('bus-number-input').value.trim(),
            driver_name: document.getElementById('driver-name-input').value.trim(),
            capacity: parseInt(document.getElementById('capacity-input').value),
            route_id: document.getElementById('route-select').value,
            status: document.getElementById('status-select').value,
        };

        try {
            const res = await fetch('/api/buses', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            if (res.ok) {
                window.closeAddBusModal();
                refreshAll();
            }
        } catch (err) {
            console.error('Failed to add bus:', err);
        }
    };

    // ─── Edit Bus Modal ──────────────────────────────────
    window.dashEditBus = function (busId) {
        const bus = buses.find(b => b.id === busId);
        if (!bus) return;

        document.getElementById('edit-bus-id-hidden').value = busId;
        document.getElementById('edit-bus-number-input').value = bus.number;
        document.getElementById('edit-driver-name-input').value = bus.driver_name;
        document.getElementById('edit-capacity-input').value = bus.capacity;
        document.getElementById('edit-route-select').value = bus.route_id;
        document.getElementById('edit-status-select').value = bus.status;

        document.getElementById('edit-bus-modal').classList.add('show');
    };

    window.closeEditBusModal = function () {
        document.getElementById('edit-bus-modal').classList.remove('show');
    };

    window.submitEditBus = async function (e) {
        e.preventDefault();
        const busId = document.getElementById('edit-bus-id-hidden').value;

        const data = {
            number: document.getElementById('edit-bus-number-input').value.trim(),
            driver_name: document.getElementById('edit-driver-name-input').value.trim(),
            capacity: parseInt(document.getElementById('edit-capacity-input').value),
            route_id: document.getElementById('edit-route-select').value,
            status: document.getElementById('edit-status-select').value,
        };

        try {
            const res = await fetch(`/api/buses/${busId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            if (res.ok) {
                window.closeEditBusModal();
                refreshAll();
            }
        } catch (err) {
            console.error('Failed to edit bus:', err);
        }
    };

    // ─── Toggle Bus Status ───────────────────────────────
    window.dashToggleBus = async function (busId, currentStatus) {
        const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
        try {
            await fetch(`/api/buses/${busId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });
            refreshAll();
        } catch (err) {
            console.error('Failed to toggle bus:', err);
        }
    };

    // ─── Delete Bus ──────────────────────────────────────
    window.dashDeleteBus = async function (busId) {
        if (!confirm(`Are you sure you want to delete ${busId}?`)) return;
        try {
            await fetch(`/api/buses/${busId}`, { method: 'DELETE' });
            refreshAll();
        } catch (err) {
            console.error('Failed to delete bus:', err);
        }
    };

    // ─── Refresh Functions ───────────────────────────────
    window.refreshStats = fetchStats;
    window.refreshBuses = async function () {
        try {
            const res = await fetch('/api/buses');
            buses = await res.json();
            renderBusTable(buses);
        } catch (err) {
            console.error('Failed to refresh buses:', err);
        }
    };

    function refreshAll() {
        fetchStats();
        fetchAlerts();
        window.refreshBuses();
    }

    // ─── Initialize ──────────────────────────────────────
    function init() {
        initSocket();
        fetchStats();
        fetchRoutes();
        fetchAlerts();

        // Auto-refresh alerts every 15 seconds
        setInterval(fetchAlerts, 15000);
        setInterval(fetchStats, 10000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
