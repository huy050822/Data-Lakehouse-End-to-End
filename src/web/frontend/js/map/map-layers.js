export const basemapConfigs = [
    {
        id: 'standard',
        label: 'Bản đồ thường',
        layerId: 'basemap-osm-layer',
        sourceId: 'basemap-osm-source',
        tiles: [
            'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
        ],
        maxzoom: 19,
        attribution: '© OpenStreetMap contributors'
    },
    {
        id: 'earth',
        label: 'Vệ tinh',
        layerId: 'basemap-earth-layer',
        sourceId: 'basemap-earth-source',
        tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        ],
        maxzoom: 17,
        attribution: 'Tiles © Esri'
    },
    {
        id: 'topo',
        label: 'Địa hình',
        layerId: 'basemap-topo-layer',
        sourceId: 'basemap-topo-source',
        tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'
        ],
        maxzoom: 16,
        attribution: 'Tiles © Esri'
    }
];

export function createBasemapStyle(activeBasemapId = 'earth') {
    const basemapSources = {};
    const basemapLayers = [];

    basemapConfigs.forEach(cfg => {
        basemapSources[cfg.sourceId] = {
            type: 'raster',
            tiles: cfg.tiles,
            tileSize: 256,
            maxzoom: cfg.maxzoom,
            attribution: cfg.attribution
        };
        basemapLayers.push({
            id: cfg.layerId,
            type: 'raster',
            source: cfg.sourceId,
            minzoom: 0,
            maxzoom: 22,
            layout: {
                visibility: cfg.id === activeBasemapId ? 'visible' : 'none'
            }
        });
    });

    return { basemapSources, basemapLayers };
}

export function createBasemapSwitcher({ mapContainer, urbanMap, initialBasemapId = 'earth' }) {
    const mapFrame = mapContainer.parentElement;
    if (!mapFrame || mapFrame.querySelector('#basemap-switcher')) return;

    let activeBasemapId = initialBasemapId;

    const switcher = document.createElement('div');
    switcher.id = 'basemap-switcher';
    Object.assign(switcher.style, {
        position: 'absolute',
        bottom: '14px',
        left: '12px',
        zIndex: '25',
        display: 'flex',
        gap: '4px',
        padding: '4px',
        background: 'rgba(255, 255, 255, 0.96)',
        border: '1px solid #cbd5e1',
        borderRadius: '8px',
        boxShadow: '0 2px 10px rgba(0, 0, 0, 0.2)'
    });

    // Chặn sự kiện truyền xuống bản đồ để không mở form chấm điểm khi bấm đổi lớp
    ['click', 'dblclick', 'mousedown', 'mouseup', 'touchstart', 'pointerdown'].forEach(type => {
        switcher.addEventListener(type, event => event.stopPropagation());
    });

    const buttons = new Map();

    function updateButtonStyles() {
        basemapConfigs.forEach(cfg => {
            const btn = buttons.get(cfg.id);
            if (!btn) return;
            const isActive = cfg.id === activeBasemapId;
            Object.assign(btn.style, {
                background: isActive ? '#1565c0' : 'transparent',
                color: isActive ? '#ffffff' : '#1f2937'
            });
        });
    }

    function switchBasemap(targetId) {
        activeBasemapId = targetId;
        basemapConfigs.forEach(cfg => {
            if (urbanMap.getLayer(cfg.layerId)) {
                urbanMap.setLayoutProperty(
                    cfg.layerId,
                    'visibility',
                    cfg.id === targetId ? 'visible' : 'none'
                );
            }
        });
        updateButtonStyles();
    }

    basemapConfigs.forEach(cfg => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = cfg.label;
        Object.assign(btn.style, {
            padding: '6px 10px',
            border: 'none',
            borderRadius: '6px',
            fontSize: '12px',
            fontWeight: '700',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            transition: 'background-color 0.15s ease, color 0.15s ease'
        });
        btn.addEventListener('click', () => switchBasemap(cfg.id));
        buttons.set(cfg.id, btn);
        switcher.appendChild(btn);
    });

    updateButtonStyles();
    mapFrame.appendChild(switcher);
}

// =====================================================
// TỰ ĐỘNG PHỐI MÀU PASTEL + VIỀN CÙNG TÔNG (TRÁNH TRÙNG MÀU GIÁP RANH)
// =====================================================
const wardPalette = [
    { fill: '#bbf7d0', border: '#3d9960' }, // Xanh lá dịu
    { fill: '#bae6fd', border: '#3b82c4' }, // Xanh dương nhạt
    { fill: '#e9d5ff', border: '#7c5cbf' }, // Tím oải hương
    { fill: '#fbcfe8', border: '#c45b90' }, // Hồng phấn
    { fill: '#fef3c7', border: '#c29243' }, // Vàng kem / be
    { fill: '#ccfbf1', border: '#2f9694' }, // Xanh ngọc
    { fill: '#d9f99d', border: '#73a339' }, // Xanh cốm
    { fill: '#fed7aa', border: '#c47a47' }  // Cam đào nhạt
];

export function assignDistinctWardColors(features) {
    const vertexMap = new Map();
    const neighbors = features.map(() => new Set());

    function indexRing(ring, featureIdx) {
        if (!Array.isArray(ring)) return;
        for (const coord of ring) {
            if (!Array.isArray(coord) || coord.length < 2) continue;
            const key = `${Number(coord[0]).toFixed(3)},${Number(coord[1]).toFixed(3)}`;
            let owners = vertexMap.get(key);
            if (!owners) {
                owners = [];
                vertexMap.set(key, owners);
            }
            for (const otherIdx of owners) {
                if (otherIdx !== featureIdx) {
                    neighbors[featureIdx].add(otherIdx);
                    neighbors[otherIdx].add(featureIdx);
                }
            }
            if (!owners.includes(featureIdx)) {
                owners.push(featureIdx);
            }
        }
    }

    features.forEach((feature, idx) => {
        const geom = feature?.geometry;
        if (!geom || !geom.coordinates) return;
        if (geom.type === 'Polygon') {
            geom.coordinates.forEach(ring => indexRing(ring, idx));
        } else if (geom.type === 'MultiPolygon') {
            geom.coordinates.forEach(poly =>
                poly.forEach(ring => indexRing(ring, idx))
            );
        }
    });

    const assigned = new Array(features.length).fill(-1);
    features.forEach((feature, idx) => {
        const usedColors = new Set();
        neighbors[idx].forEach(nIdx => {
            if (assigned[nIdx] !== -1) usedColors.add(assigned[nIdx]);
        });

        let chosen = idx % wardPalette.length;
        for (let offset = 0; offset < wardPalette.length; offset++) {
            const candidate = (idx + offset) % wardPalette.length;
            if (!usedColors.has(candidate)) {
                chosen = candidate;
                break;
            }
        }

        assigned[idx] = chosen;
        feature.properties = feature.properties || {};
        feature.properties._fill_color = wardPalette[chosen].fill;
        feature.properties._border_color = wardPalette[chosen].border;
    });
}

export function addWardLayers(urbanMap, geojsonData) {
    urbanMap.addSource('custom-wards', {
        'type': 'geojson',
        'data': geojsonData
    });

    urbanMap.addLayer({
        'id': 'ward-fills',
        'type': 'fill',
        'source': 'custom-wards',
        'paint': {
            'fill-color': ['coalesce', ['get', '_fill_color'], '#e2e8f0'],
            'fill-opacity': 0.35
        }
    });

    urbanMap.addLayer({
        'id': 'ward-highlight',
        'type': 'fill',
        'source': 'custom-wards',
        'paint': {
            'fill-color': '#1565c0',
            'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.4, 0]
        }
    });

    urbanMap.addLayer({
        'id': 'ward-selected',
        'type': 'fill',
        'source': 'custom-wards',
        'filter': ['==', ['get', 'name'], ''],
        'paint': {
            'fill-color': ['coalesce', ['get', '_border_color'], '#3b82c4'],
            'fill-opacity': 0.6
        }
    });

    urbanMap.addLayer({
        'id': 'ward-boundaries',
        'type': 'line',
        'source': 'custom-wards',
        'paint': {
            'line-color': ['coalesce', ['get', '_border_color'], '#64748b'],
            'line-width': 1.8
        }
    });

    urbanMap.addLayer({
        'id': 'ward-selected-outline',
        'type': 'line',
        'source': 'custom-wards',
        'filter': ['==', ['get', 'name'], ''],
        'paint': {
            'line-color': ['coalesce', ['get', '_border_color'], '#1e3a8a'],
            'line-width': 3
        }
    });
}

// =====================================================
// TÍNH TÂM THỊ GIÁC (VISUAL CENTER) ĐỂ NHÃN NẰM GỌN TRONG VÙNG
// =====================================================
function pointToSegmentDistSq(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return (px - x1) ** 2 + (py - y1) ** 2;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    return (px - projX) ** 2 + (py - projY) ** 2;
}

function minDistSqToPolygonEdges(px, py, rings) {
    let minDist = Infinity;
    for (const ring of rings) {
        if (!Array.isArray(ring) || ring.length < 2) continue;
        const step = Math.max(1, Math.floor(ring.length / 200));
        for (let i = 0; i < ring.length - 1; i += step) {
            const next = Math.min(i + step, ring.length - 1);
            const d = pointToSegmentDistSq(
                px, py,
                ring[i][0], ring[i][1],
                ring[next][0], ring[next][1]
            );
            if (d < minDist) minDist = d;
        }
    }
    return minDist;
}

function getVisualCenterPoint(feature) {
    if (typeof turf === 'undefined' || !feature?.geometry) return null;

    let targetPoly = feature;
    if (feature.geometry.type === 'MultiPolygon') {
        let maxArea = -1;
        for (const polyCoords of feature.geometry.coordinates) {
            try {
                const candidatePoly = turf.polygon(polyCoords);
                const area = turf.area(candidatePoly);
                if (area > maxArea) {
                    maxArea = area;
                    targetPoly = candidatePoly;
                }
            } catch (_) {}
        }
    }

    if (targetPoly.geometry.type !== 'Polygon') {
        return turf.pointOnFeature(feature);
    }

    const rings = targetPoly.geometry.coordinates;
    const candidates = [];

    try { candidates.push(turf.centerOfMass(targetPoly)); } catch (_) {}
    try { candidates.push(turf.centroid(targetPoly)); } catch (_) {}

    const [minX, minY, maxX, maxY] = turf.bbox(targetPoly);
    const gridSize = 7;
    for (let gx = 1; gx <= gridSize; gx++) {
        for (let gy = 1; gy <= gridSize; gy++) {
            const lng = minX + (maxX - minX) * (gx / (gridSize + 1));
            const lat = minY + (maxY - minY) * (gy / (gridSize + 1));
            candidates.push(turf.point([lng, lat]));
        }
    }

    let bestPoint = null;
    let bestScore = -1;

    for (const pt of candidates) {
        try {
            if (!turf.booleanPointInPolygon(pt, targetPoly)) continue;
            const [px, py] = pt.geometry.coordinates;
            const score = minDistSqToPolygonEdges(px, py, rings);
            if (score > bestScore) {
                bestScore = score;
                bestPoint = pt;
            }
        } catch (_) {}
    }

    return bestPoint || turf.pointOnFeature(targetPoly);
}

export function addWardLabelLayer(urbanMap, geojsonData) {
    const wardLabelFeatures = (geojsonData.features || [])
        .map(feature => {
            const wardName = feature?.properties?.name;
            if (!wardName || !feature?.geometry) return null;

            let labelPoint = null;
            try {
                labelPoint = getVisualCenterPoint(feature);
            } catch (_) {
                labelPoint = null;
            }
            if (!labelPoint) return null;

            return {
                type: 'Feature',
                properties: { name: wardName },
                geometry: labelPoint.geometry
            };
        })
        .filter(Boolean);

    const labelSourceId = wardLabelFeatures.length > 0
        ? 'ward-label-points'
        : 'custom-wards';

    if (wardLabelFeatures.length > 0) {
        urbanMap.addSource('ward-label-points', {
            type: 'geojson',
            data: {
                type: 'FeatureCollection',
                features: wardLabelFeatures
            }
        });
    }

    urbanMap.addLayer({
        id: 'ward-labels',
        type: 'symbol',
        source: labelSourceId,
        minzoom: 8,
        layout: {
            'text-field': ['get', 'name'],
            'text-font': ['Noto Sans Bold'],
            'text-size': [
                'interpolate', ['linear'], ['zoom'],
                8, 9.5,
                10, 11,
                12, 12.5,
                14, 14
            ],
            'text-max-width': 12,
            'text-anchor': 'center',
            'text-justify': 'center',
            'text-padding': 8,
            'text-allow-overlap': false,
            'text-ignore-placement': false
        },
        paint: {
            'text-color': '#1e293b',
            'text-halo-color': 'rgba(255, 255, 255, 0.95)',
            'text-halo-width': 2.5,
            'text-halo-blur': 0.5
        }
    });
}

export const adminDotIconDefinitions = {
    'icon-y-te': {
        color: '#16a34a',
        symbol: '<path d="M28 18h8v9h9v8h-9v9h-8v-9h-9v-8h9z" fill="#ffffff"/>'
    },
    'icon-cong-an': {
        color: '#2563eb',
        symbol: '<path d="M32 17l4.2 8.5 9.4 1.4-6.8 6.6 1.6 9.3-8.4-4.4-8.4 4.4 1.6-9.3-6.8-6.6 9.4-1.4z" fill="#ffffff"/>'
    },
    'icon-truong-hoc': {
        color: '#f59e0b',
        symbol: '<path d="M15 29l17-11 17 11v3H15z" fill="#ffffff"/><path d="M19 33h26v13H19z" fill="none" stroke="#ffffff" stroke-width="3"/><path d="M29 36h6v10h-6z" fill="#ffffff"/><path d="M13 49h38" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>'
    },
    'icon-khac': {
        color: '#9333ea',
        symbol: '<path d="M32 17l4.5 9.2 10.1 1.5-7.3 7.1 1.7 10-9-4.8-9 4.8 1.7-10-7.3-7.1 10.1-1.5z" fill="#ffffff"/>'
    },
    'icon-default': {
        color: '#dc2626',
        symbol: '<circle cx="32" cy="32" r="7" fill="#ffffff"/>'
    }
};

export function addAdminDotsLayerAndFilter(urbanMap) {
    const loadAdminDotIcon = (iconId, definition) => new Promise((resolve, reject) => {
        if (urbanMap.hasImage(iconId)) {
            resolve();
            return;
        }

        const svg = `
            <svg xmlns="http://www.w3.org/2000/svg" width="64" height="80" viewBox="0 0 64 80">
                <path d="M32 2C15.4 2 2 15.4 2 32c0 22 30 46 30 46s30-24 30-46C62 15.4 48.6 2 32 2z"
                      fill="${definition.color}" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>
                <circle cx="32" cy="31" r="19" fill="${definition.color}" stroke="#ffffff" stroke-width="2.5"/>
                ${definition.symbol}
            </svg>`;
        const image = new Image();
        image.onload = () => {
            try {
                urbanMap.addImage(iconId, image, { pixelRatio: 2 });
                resolve();
            } catch (error) {
                reject(error);
            }
        };
        image.onerror = () => reject(new Error(`Không tải được icon ${iconId}`));
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });

    Promise.all(
        Object.entries(adminDotIconDefinitions).map(([iconId, definition]) =>
            loadAdminDotIcon(iconId, definition)
        )
    ).then(() => {
        if (!urbanMap.getLayer('admin-dots-layer')) {
            urbanMap.addLayer({
                id: 'admin-dots-layer',
                type: 'symbol',
                source: 'admin-dots-source',
                layout: {
                    'icon-image': [
                        'match',
                        ['get', 'type'],
                        'y_te', 'icon-y-te',
                        'cong_an', 'icon-cong-an',
                        'truong_hoc', 'icon-truong-hoc',
                        'khac', 'icon-khac',
                        'icon-default'
                    ],
                    'icon-size': [
                        'interpolate', ['linear'], ['zoom'],
                        9, 0.38,
                        12, 0.55,
                        15, 0.72,
                        18, 0.85
                    ],
                    'icon-anchor': 'bottom',
                    'icon-allow-overlap': true,
                    'icon-ignore-placement': true
                }
            });
        }

        // =====================================================
        // BỘ LỌC CƠ SỞ TRÊN BẢN ĐỒ (SIDEBAR ẨN/HIỆN)
        // Chỉ lọc lớp icon, không thay đổi/xóa dữ liệu GeoJSON.
        // =====================================================
        (function createFacilityFilterSidebar() {
            const mapElement = document.getElementById('danang-map');
            const mapFrame = mapElement?.parentElement;
            if (!mapElement || !mapFrame || mapFrame.querySelector('#facility-filter-sidebar')) return;

            const filterTypes = [
                { value: 'cong_an', label: 'Cơ sở công an', iconId: 'icon-cong-an' },
                { value: 'y_te', label: 'Cơ sở y tế', iconId: 'icon-y-te' },
                { value: 'truong_hoc', label: 'Trường học', iconId: 'icon-truong-hoc' },
                { value: 'khac', label: 'Cơ sở khác', iconId: 'icon-khac' }
            ];
            const selectedTypes = new Set(filterTypes.map(item => item.value));

            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.id = 'facility-filter-toggle';
            toggle.textContent = '☷  Lọc cơ sở';
            toggle.title = 'Hiện/ẩn bộ lọc cơ sở trên bản đồ';
            Object.assign(toggle.style, {
                position: 'absolute', top: '12px', left: '12px', zIndex: '25',
                padding: '9px 12px', background: '#ffffff', color: '#1f2937',
                border: '1px solid #cbd5e1', borderRadius: '7px',
                boxShadow: '0 2px 8px rgba(0,0,0,.18)', fontSize: '13px',
                fontWeight: '700', cursor: 'pointer'
            });

            const panel = document.createElement('div');
            panel.id = 'facility-filter-sidebar';
            panel.hidden = true;
            Object.assign(panel.style, {
                position: 'absolute', top: '56px', left: '12px', zIndex: '25',
                width: '230px', maxWidth: 'calc(100% - 24px)', padding: '13px',
                background: '#ffffff', border: '1px solid #cbd5e1',
                borderRadius: '8px', boxShadow: '0 5px 18px rgba(0,0,0,.22)',
                color: '#1f2937', fontSize: '13px'
            });

            const stopMapEvent = event => event.stopPropagation();
            [toggle, panel].forEach(element => {
                ['click', 'dblclick', 'mousedown', 'mouseup', 'touchstart', 'pointerdown'].forEach(type =>
                    element.addEventListener(type, stopMapEvent)
                );
            });

            const heading = document.createElement('div');
            heading.textContent = 'HIỂN THỊ CƠ SỞ';
            Object.assign(heading.style, {
                fontWeight: '800', fontSize: '12px', letterSpacing: '.04em',
                paddingBottom: '9px', marginBottom: '8px', borderBottom: '1px solid #e5e7eb'
            });
            panel.appendChild(heading);

            const rows = new Map();
            const makeCheckboxRow = (id, label, iconId, checked, bold = false) => {
                const row = document.createElement('label');
                Object.assign(row.style, {
                    display: 'flex', alignItems: 'center', gap: '9px',
                    padding: '8px 5px', cursor: 'pointer',
                    fontWeight: bold ? '800' : '600', borderRadius: '5px'
                });
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.id = id;
                checkbox.checked = checked;
                checkbox.style.width = '16px';
                checkbox.style.height = '16px';
                checkbox.style.accentColor = '#1565c0';

                let symbol;
                if (iconId && adminDotIconDefinitions[iconId]) {
                    const definition = adminDotIconDefinitions[iconId];
                    const svg = `
                        <svg xmlns="http://www.w3.org/2000/svg" width="64" height="80" viewBox="0 0 64 80">
                            <path d="M32 2C15.4 2 2 15.4 2 32c0 22 30 46 30 46s30-24 30-46C62 15.4 48.6 2 32 2z"
                                  fill="${definition.color}" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>
                            <circle cx="32" cy="31" r="19" fill="${definition.color}" stroke="#ffffff" stroke-width="2.5"/>
                            ${definition.symbol}
                        </svg>`;
                    symbol = document.createElement('img');
                    symbol.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
                    symbol.alt = '';
                    symbol.width = 22;
                    symbol.height = 28;
                    symbol.style.objectFit = 'contain';
                    symbol.style.flex = '0 0 22px';
                } else {
                    symbol = document.createElement('span');
                    symbol.textContent = '☷';
                    symbol.style.width = '22px';
                    symbol.style.textAlign = 'center';
                }

                const text = document.createElement('span');
                text.textContent = label;
                row.append(checkbox, symbol, text);
                return { row, checkbox };
            };

            const allRow = makeCheckboxRow('facility-filter-all', 'Hiển thị tất cả', null, true, true);
            panel.appendChild(allRow.row);
            const separator = document.createElement('div');
            Object.assign(separator.style, { borderTop: '1px solid #e5e7eb', margin: '5px 0' });
            panel.appendChild(separator);

            filterTypes.forEach(item => {
                const entry = makeCheckboxRow(
                    `facility-filter-${item.value}`,
                    item.label,
                    item.iconId,
                    true
                );
                rows.set(item.value, entry.checkbox);
                panel.appendChild(entry.row);
                entry.checkbox.addEventListener('change', () => {
                    if (entry.checkbox.checked) selectedTypes.add(item.value);
                    else selectedTypes.delete(item.value);
                    allRow.checkbox.checked = selectedTypes.size === filterTypes.length;
                    applyFacilityFilter();
                });
            });

            function applyFacilityFilter() {
                if (!urbanMap.getLayer('admin-dots-layer')) return;
                if (selectedTypes.size === filterTypes.length) {
                    urbanMap.setFilter('admin-dots-layer', null);
                } else if (selectedTypes.size === 0) {
                    urbanMap.setFilter('admin-dots-layer', ['==', ['get', 'type'], '__no_facility_type_selected__']);
                } else {
                    urbanMap.setFilter('admin-dots-layer', [
                        'in', ['get', 'type'], ['literal', Array.from(selectedTypes)]
                    ]);
                }
            }

            allRow.checkbox.addEventListener('change', () => {
                filterTypes.forEach(item => {
                    const checkbox = rows.get(item.value);
                    checkbox.checked = allRow.checkbox.checked;
                    if (allRow.checkbox.checked) selectedTypes.add(item.value);
                    else selectedTypes.delete(item.value);
                });
                applyFacilityFilter();
            });

            toggle.addEventListener('click', () => {
                panel.hidden = !panel.hidden;
                toggle.setAttribute('aria-expanded', String(!panel.hidden));
            });
            mapFrame.append(toggle, panel);
            toggle.setAttribute('aria-controls', panel.id);
            toggle.setAttribute('aria-expanded', 'false');
        })();
    }).catch(error => {
        console.error('Lỗi khởi tạo icon điểm admin:', error);
    });
}