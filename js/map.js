const WEATHER_API_KEY = "65771a4b8c3db27049a4555b0224b8e8";
const BASE_URL = "https://api.openweathermap.org/data/2.5";
const GEO_URL = "https://api.openweathermap.org/geo/1.0";

const mapState = {
    unit: localStorage.getItem("weathernow_unit") || "C",
    theme: localStorage.getItem("weathernow_theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    activeLayerName: "temp_new",
    layerOpacity: 0.75,
    activeBaseMap: "street",
    showCityPins: true,
    lastWeatherData: null,
    lastForecastData: null,
    lastAqiData: null,
    lastResolvedPlace: null,
    lastCoords: { lat: 51.5074, lng: -0.1278 },
    suggestions: [],
    activeSuggestionIndex: -1,
    cityBadgeMap: new Map()
};

// In-memory 5-minute telemetry cache for 0ms repeat inspections
const telemetryCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
let currentInspectToken = 0;

// Curated global/regional hub cities for live map weather pills
const HUB_CITIES = [
    { name: "London", country: "GB", lat: 51.5074, lon: -0.1278 },
    { name: "New York", country: "US", lat: 40.7128, lon: -74.006 },
    { name: "Tokyo", country: "JP", lat: 35.6762, lon: 139.6503 },
    { name: "Dubai", country: "AE", lat: 25.2048, lon: 55.2708 },
    { name: "Islamabad", country: "PK", lat: 33.6844, lon: 73.0479 },
    { name: "Paris", country: "FR", lat: 48.8566, lon: 2.3522 },
    { name: "Sydney", country: "AU", lat: -33.8688, lon: 151.2093 },
    { name: "Singapore", country: "SG", lat: 1.3521, lon: 103.8198 },
    { name: "Istanbul", country: "TR", lat: 41.0082, lon: 28.9784 },
    { name: "Cairo", country: "EG", lat: 30.0444, lon: 31.2357 }
];

// Standard OpenStreetMap tile URL (100% free, no API key or watermark)
const OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &bull; OpenWeatherMap';

const weatherIcons = {
    Clear: "fa-sun",
    Clouds: "fa-cloud-sun",
    Rain: "fa-cloud-showers-heavy",
    Drizzle: "fa-cloud-rain",
    Thunderstorm: "fa-bolt",
    Snow: "fa-snowflake",
    Mist: "fa-smog",
    Smoke: "fa-smog",
    Haze: "fa-smog",
    Dust: "fa-smog",
    Fog: "fa-smog"
};

let map = null;
const baseLayerCache = {};
let hybridLabelsLayer = null;
const radarLayerCache = {};
let activeBaseLayer = null;
let weatherTileLayer = null;
let activeMarker = null;
let cityPinsLayerGroup = null;
let mapDebounceTimer = null;

// DOM Elements
const mapWrapper = document.getElementById("map-wrapper");
const mapSearchForm = document.getElementById("map-search-form");
const locationInput = document.getElementById("location-input");
const mapClearBtn = document.getElementById("map-clear-btn");
const mapSuggestionsList = document.getElementById("map-suggestions");
const mapQuickChips = document.getElementById("map-quick-chips");
const mapLocateBtn = document.getElementById("map-locate-btn");
const mapAlert = document.getElementById("map-alert");
const mapAlertMsg = document.getElementById("map-alert-msg");
const layerButtonsContainer = document.getElementById("layer-buttons");
const toggleCityPinsCheckbox = document.getElementById("toggle-city-pins");
const opacityControlWrap = document.getElementById("opacity-control");
const layerOpacitySlider = document.getElementById("layer-opacity");
const opacityValueLabel = document.getElementById("opacity-value");
const basemapSwitcher = document.getElementById("basemap-switcher");
const recenterPinBtn = document.getElementById("recenter-pin-btn");
const fullscreenMapBtn = document.getElementById("fullscreen-map-btn");
const radarLegend = document.getElementById("radar-legend");
const legendTitle = document.getElementById("legend-title");
const legendBar = document.getElementById("legend-bar");
const legendScale = document.getElementById("legend-scale");
const cursorCoordsText = document.getElementById("cursor-coords-text");
const copyCoordsBtn = document.getElementById("copy-coords-btn");
const copyCoordsText = document.getElementById("copy-coords-text");
const unitToggleBtn = document.getElementById("unit-toggle");
const themeToggleBtn = document.getElementById("theme-toggle");
const aboutBtn = document.getElementById("about-btn");
const aboutModal = document.getElementById("about-modal");
const closeAboutBtn = document.getElementById("close-about-btn");

document.addEventListener("DOMContentLoaded", () => {
    const yearEl = document.getElementById("current-year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    applyTheme(mapState.theme);
    updateUnitToggleUI();
    renderQuickJumpChips();
    initMap();
});

function getCacheKey(lat, lng) {
    return `${Number(lat).toFixed(2)},${Number(lng).toFixed(2)}`;
}

function readSavedLocation() {
    try {
        return JSON.parse(localStorage.getItem("weathernow_last_location") || "null");
    } catch {
        return null;
    }
}

function writeSavedLocation(place) {
    if (!place || typeof place.lat !== "number" || typeof place.lon !== "number") return;
    localStorage.setItem("weathernow_last_location", JSON.stringify(place));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 3500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function parseGpsCoordinates(input) {
    const match = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const lat = parseFloat(match[1]);
    const lon = parseFloat(match[2]);
    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return null;
    }
    return { lat, lon };
}

async function resolveLocations(query, fastFirstMatch = false) {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const coords = parseGpsCoordinates(trimmed);
    if (coords) {
        let revPlace = null;
        try {
            const revRes = await fetchWithTimeout(`${GEO_URL}/reverse?lat=${coords.lat}&lon=${coords.lon}&limit=1&appid=${WEATHER_API_KEY}`, {}, 2000);
            if (revRes.ok) {
                const revData = await revRes.json();
                if (Array.isArray(revData) && revData.length > 0) {
                    revPlace = revData[0];
                }
            }
        } catch {
            // Fallback to coordinates string
        }
        return [
            {
                name: revPlace ? revPlace.name : `GPS (${coords.lat.toFixed(3)}, ${coords.lon.toFixed(3)})`,
                state: revPlace ? revPlace.state || "" : "",
                country: revPlace ? revPlace.country || "" : "",
                lat: coords.lat,
                lon: coords.lon
            }
        ];
    }

    const results = [];
    const seenKeys = new Set();

    const addUnique = (item) => {
        const key = `${item.lat.toFixed(2)},${item.lon.toFixed(2)},${(item.name || "").toLowerCase()}`;
        if (!seenKeys.has(key)) {
            seenKeys.add(key);
            results.push(item);
        }
    };

    const owmPromise = fetchWithTimeout(`${GEO_URL}/direct?q=${encodeURIComponent(trimmed)}&limit=5&appid=${WEATHER_API_KEY}`, {}, 2200)
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []);

    if (fastFirstMatch) {
        const owmList = await owmPromise;
        if (Array.isArray(owmList) && owmList.length > 0) {
            owmList.forEach((loc) => {
                if (typeof loc.lat === "number" && typeof loc.lon === "number") {
                    addUnique({
                        name: loc.name,
                        state: loc.state || "",
                        country: loc.country || "",
                        lat: loc.lat,
                        lon: loc.lon
                    });
                }
            });
            return results;
        }
    }

    const nomPromise = fetchWithTimeout(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(trimmed)}&limit=5&addressdetails=1`,
        { headers: { "Accept-Language": "en" } },
        2500
    )
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => []);

    const [owmList, nomList] = await Promise.all([owmPromise, nomPromise]);

    if (Array.isArray(owmList)) {
        owmList.forEach((loc) => {
            if (typeof loc.lat === "number" && typeof loc.lon === "number") {
                addUnique({
                    name: loc.name,
                    state: loc.state || "",
                    country: loc.country || "",
                    lat: loc.lat,
                    lon: loc.lon
                });
            }
        });
    }

    if (Array.isArray(nomList)) {
        nomList.forEach((item) => {
            const lat = parseFloat(item.lat);
            const lon = parseFloat(item.lon);
            if (!isNaN(lat) && !isNaN(lon)) {
                const addr = item.address || {};
                const primaryName =
                    item.name ||
                    addr.city ||
                    addr.town ||
                    addr.village ||
                    addr.county ||
                    addr.state_district ||
                    (item.display_name ? item.display_name.split(",")[0] : trimmed);
                const stateName = addr.state || addr.region || addr.county || "";
                const countryCode = addr.country_code ? addr.country_code.toUpperCase() : (addr.country || "");

                addUnique({
                    name: primaryName,
                    state: stateName !== primaryName ? stateName : "",
                    country: countryCode,
                    lat,
                    lon
                });
            }
        });
    }

    return results;
}

function initMap() {
    const mapElement = document.getElementById("map");
    if (!mapElement || typeof L === "undefined") return;

    const savedLoc = readSavedLocation();
    if (savedLoc && typeof savedLoc.lat === "number" && typeof savedLoc.lon === "number") {
        mapState.lastCoords = { lat: savedLoc.lat, lng: savedLoc.lon };
    }

    map = L.map("map", {
        center: [mapState.lastCoords.lat, mapState.lastCoords.lng],
        zoom: 6,
        zoomControl: true,
        preferCanvas: true,
        fadeAnimation: true,
        zoomAnimation: true
    });

    // Standard clean OpenStreetMap layer (fast, zero watermarks)
    L.tileLayer(OSM_TILE_URL, {
        maxZoom: 19,
        keepBuffer: 4,
        updateWhenIdle: false,
        attribution: OSM_ATTRIBUTION
    }).addTo(map);

    // Set initial weather radar overlay
    setWeatherOverlayLayer(mapState.activeLayerName);

    // Layer group for City Weather Pills
    cityPinsLayerGroup = L.layerGroup().addTo(map);

    // Live cursor coordinate tracker
    map.on("mousemove", (e) => {
        if (cursorCoordsText) {
            cursorCoordsText.textContent = `Lat ${e.latlng.lat.toFixed(3)}°, Lng ${e.latlng.lng.toFixed(3)}°`;
        }
    });

    // Map click handler
    map.on("click", (e) => {
        const { lat, lng } = e.latlng;
        inspectLocation(lat, lng, null);
    });

    // Inspect initial location immediately
    if (savedLoc && typeof savedLoc.lat === "number" && typeof savedLoc.lon === "number") {
        inspectLocation(savedLoc.lat, savedLoc.lon, savedLoc);
    } else {
        inspectLocation(mapState.lastCoords.lat, mapState.lastCoords.lng, {
            name: "London",
            country: "GB",
            lat: 51.5074,
            lon: -0.1278
        });
    }

    // Load background city weather pills progressively without competing with initial point fetch
    setTimeout(() => {
        loadCityWeatherBadgesProgressively();
    }, 150);
}

function setWeatherOverlayLayer(layerName) {
    if (!map) return;

    if (weatherTileLayer && map.hasLayer(weatherTileLayer)) {
        map.removeLayer(weatherTileLayer);
    }
    weatherTileLayer = null;
    mapState.activeLayerName = layerName;

    if (layerName && layerName !== "none") {
        if (!radarLayerCache[layerName]) {
            radarLayerCache[layerName] = L.tileLayer(
                `https://tile.openweathermap.org/map/${layerName}/{z}/{x}/{y}.png?appid=${WEATHER_API_KEY}`,
                {
                    maxZoom: 19,
                    keepBuffer: 3,
                    updateWhenIdle: false,
                    opacity: mapState.layerOpacity,
                    attribution: "Radar &copy; OpenWeatherMap"
                }
            );
        }
        weatherTileLayer = radarLayerCache[layerName];
        weatherTileLayer.setOpacity(mapState.layerOpacity);
        weatherTileLayer.addTo(map);
        if (opacityControlWrap) opacityControlWrap.classList.remove("hidden");
    } else if (opacityControlWrap) {
        opacityControlWrap.classList.add("hidden");
    }

    updateRadarLegend(layerName);
}

function updateRadarLegend(layerName) {
    if (!radarLegend || !legendTitle || !legendBar || !legendScale) return;

    if (!layerName || layerName === "none") {
        radarLegend.classList.add("hidden");
        return;
    }
    radarLegend.classList.remove("hidden");

    const isF = mapState.unit === "F";
    const configs = {
        temp_new: {
            title: `Temperature (${isF ? "°F" : "°C"})`,
            barClass: "legend-bar temp-gradient",
            scale: isF ? ["-4°", "32°", "59°", "77°", "104°+"] : ["-20°", "0°", "15°", "25°", "40°+"]
        },
        precipitation_new: {
            title: "Precipitation (mm/h)",
            barClass: "legend-bar rain-gradient",
            scale: ["0", "1", "5", "15", "50+"]
        },
        clouds_new: {
            title: "Cloud Cover (%)",
            barClass: "legend-bar cloud-gradient",
            scale: ["0%", "25%", "50%", "75%", "100%"]
        },
        wind_new: {
            title: `Wind Speed (${isF ? "mph" : "km/h"})`,
            barClass: "legend-bar wind-gradient",
            scale: isF ? ["0", "12", "25", "45", "75+"] : ["0", "20", "40", "70", "120+"]
        },
        pressure_new: {
            title: "Sea Level Pressure (hPa)",
            barClass: "legend-bar pressure-gradient",
            scale: ["960", "990", "1013", "1030", "1050"]
        }
    };

    const cfg = configs[layerName] || configs.temp_new;
    legendTitle.textContent = cfg.title;
    legendBar.className = cfg.barClass;
    legendScale.innerHTML = cfg.scale.map((s) => `<span>${s}</span>`).join("");
}

// Render Quick-Jump Chips (Recent cities + Global Hubs)
function renderQuickJumpChips() {
    if (!mapQuickChips) return;
    const recent = JSON.parse(localStorage.getItem("weathernow_recent") || "[]");
    const combined = [];
    const seen = new Set();

    recent.forEach((item) => {
        if (typeof item === "object" && item.name && typeof item.lat === "number") {
            const k = item.name.toLowerCase();
            if (!seen.has(k)) {
                seen.add(k);
                combined.push(item);
            }
        }
    });

    HUB_CITIES.forEach((hub) => {
        const k = hub.name.toLowerCase();
        if (!seen.has(k) && combined.length < 7) {
            seen.add(k);
            combined.push(hub);
        }
    });

    mapQuickChips.innerHTML = combined
        .map(
            (c, i) => `
            <button type="button" class="map-chip" data-idx="${i}">
                <i class="fas fa-location-dot"></i>
                <span>${c.name}</span>
            </button>
        `
        )
        .join("");

    mapQuickChips.querySelectorAll(".map-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
            const loc = combined[parseInt(chip.dataset.idx, 10)];
            if (loc && map) {
                map.flyTo([loc.lat, loc.lon], 9, { duration: 0.9 });
                inspectLocation(loc.lat, loc.lon, loc);
            }
        });
    });
}

// Progressive Live City Weather Badges on Map (streams each pin onto the map as soon as it resolves)
function loadCityWeatherBadgesProgressively() {
    if (!cityPinsLayerGroup) return;

    const recent = JSON.parse(localStorage.getItem("weathernow_recent") || "[]").filter(
        (r) => typeof r === "object" && typeof r.lat === "number"
    );
    const targets = [...recent.slice(0, 3), ...HUB_CITIES];
    const uniqueTargets = [];
    const seen = new Set();

    targets.forEach((t) => {
        const k = getCacheKey(t.lat, t.lon);
        if (!seen.has(k)) {
            seen.add(k);
            uniqueTargets.push(t);
        }
    });

    uniqueTargets.forEach(async (city) => {
        const key = getCacheKey(city.lat, city.lon);
        try {
            const cached = telemetryCache.get(key);
            if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
                mapState.cityBadgeMap.set(key, { city, data: cached.weatherData });
                addOrUpdateSingleCityBadge(key, city, cached.weatherData);
                return;
            }

            const res = await fetchWithTimeout(
                `${BASE_URL}/weather?lat=${city.lat}&lon=${city.lon}&appid=${WEATHER_API_KEY}&units=metric`,
                {},
                3500
            );
            if (!res.ok) return;
            const data = await res.json();

            // Pre-populate telemetry cache so clicking this city pill is 0ms instant!
            if (!telemetryCache.has(key)) {
                telemetryCache.set(key, {
                    weatherData: data,
                    forecastData: null,
                    aqiData: computeInstantMapAqi(data),
                    placeObj: city,
                    timestamp: Date.now()
                });
            }

            mapState.cityBadgeMap.set(key, { city, data });
            addOrUpdateSingleCityBadge(key, city, data);
        } catch {
            // Skip failed badge quietly
        }
    });
}

function addOrUpdateSingleCityBadge(key, city, data) {
    if (!cityPinsLayerGroup || !mapState.showCityPins) return;

    const tempStr = formatTemp(data.main.temp);
    const iconClass = weatherIcons[data.weather[0].main] || "fa-cloud";

    const divIcon = L.divIcon({
        className: "city-pill-wrapper",
        html: `
            <div class="city-weather-pill" title="Click to inspect ${city.name}">
                <i class="fas ${iconClass}"></i>
                <span>${city.name}</span>
                <span class="pill-temp">${tempStr}</span>
            </div>
        `,
        iconSize: [0, 0]
    });

    const pillMarker = L.marker([city.lat, city.lon], { icon: divIcon });
    pillMarker.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        if (map) map.flyTo([city.lat, city.lon], 9, { duration: 0.85 });
        inspectLocation(city.lat, city.lon, city);
    });
    cityPinsLayerGroup.addLayer(pillMarker);
}

function renderAllCityWeatherBadges() {
    if (!cityPinsLayerGroup) return;
    cityPinsLayerGroup.clearLayers();
    if (!mapState.showCityPins) return;

    mapState.cityBadgeMap.forEach(({ city, data }, key) => {
        addOrUpdateSingleCityBadge(key, city, data);
    });
}

// Instant Physics-Based AQI Baseline + Fast Dual-Source AQI Race
function computeInstantMapAqi(weatherData) {
    const main = weatherData && weatherData.weather && weatherData.weather[0] ? weatherData.weather[0].main : "Clear";
    const visKm = weatherData && typeof weatherData.visibility === "number" ? weatherData.visibility / 1000 : 10;
    const windMs = weatherData && weatherData.wind ? weatherData.wind.speed : 3;

    let aqi = 1;
    let pm2_5 = 7.4;
    if (main === "Smoke" || main === "Dust" || main === "Sand") {
        aqi = 4;
        pm2_5 = 60.5;
    } else if (main === "Haze" || main === "Mist" || main === "Fog" || visKm < 5) {
        aqi = 3;
        pm2_5 = 29.8;
    } else if (windMs < 2.2) {
        aqi = 2;
        pm2_5 = 14.2;
    }
    return { list: [{ main: { aqi }, components: { pm2_5 } }] };
}

async function fetchMapAqi(lat, lng, fallbackWeather) {
    const owmPromise = fetchWithTimeout(`${BASE_URL}/air_pollution?lat=${lat}&lon=${lng}&appid=${WEATHER_API_KEY}`, {}, 2200)
        .then(async (r) => {
            if (!r.ok) throw new Error("OWM AQI error");
            const d = await r.json();
            if (!d || !Array.isArray(d.list) || !d.list.length) throw new Error("Empty");
            return d;
        });

    const meteoPromise = fetchWithTimeout(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&current=us_aqi,pm2_5,pm10`,
        {},
        2200
    ).then(async (r) => {
        if (!r.ok) throw new Error("Open-Meteo AQI error");
        const d = await r.json();
        const pm25 = d && d.current && typeof d.current.pm2_5 === "number" ? d.current.pm2_5 : 8.0;
        const level = pm25 <= 12 ? 1 : pm25 <= 35.4 ? 2 : pm25 <= 55.4 ? 3 : pm25 <= 150.4 ? 4 : 5;
        return {
            list: [
                {
                    main: { aqi: level, us_aqi: d.current ? d.current.us_aqi : undefined },
                    components: { pm2_5: pm25, pm10: d.current ? d.current.pm10 : 15 }
                }
            ]
        };
    });

    try {
        return await Promise.any([owmPromise, meteoPromise]);
    } catch {
        return computeInstantMapAqi(fallbackWeather);
    }
}

// Ultra-Fast Progressive Location Inspection with Cache & Token Guard
async function inspectLocation(lat, lng, resolvedPlace = null) {
    hideMapError();
    const token = ++currentInspectToken;
    const cacheKey = getCacheKey(lat, lng);

    mapState.lastCoords = { lat, lng };
    if (cursorCoordsText) {
        cursorCoordsText.textContent = `Pinned: ${lat.toFixed(3)}°, ${lng.toFixed(3)}°`;
    }

    // 1. Check 5-minute in-memory cache for 0ms instant response
    const cached = telemetryCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        const placeObj = resolvedPlace
            ? { ...cached.placeObj, name: resolvedPlace.name, state: resolvedPlace.state || "", country: resolvedPlace.country || cached.placeObj.country }
            : cached.placeObj;

        mapState.lastWeatherData = cached.weatherData;
        mapState.lastForecastData = cached.forecastData;
        mapState.lastAqiData = cached.aqiData;
        mapState.lastResolvedPlace = placeObj;

        writeSavedLocation(placeObj);
        updateWeatherInspector(cached.weatherData, cached.forecastData, lat, lng, placeObj, cached.aqiData);

        // If cached entry was from a city badge and doesn't have forecastData yet, fetch forecast + live AQI in background
        if (!cached.forecastData) {
            Promise.all([
                fetchWithTimeout(`${BASE_URL}/forecast?lat=${lat}&lon=${lng}&appid=${WEATHER_API_KEY}&units=metric`, {}, 3500)
                    .then((r) => (r.ok ? r.json() : null))
                    .catch(() => null),
                fetchMapAqi(lat, lng, cached.weatherData)
            ]).then(([forecastData, liveAqi]) => {
                if (token !== currentInspectToken) return;
                cached.forecastData = forecastData;
                cached.aqiData = liveAqi;
                mapState.lastForecastData = forecastData;
                mapState.lastAqiData = liveAqi;
                updateWeatherInspector(cached.weatherData, forecastData, lat, lng, placeObj, liveAqi);
            });
        }
        return;
    }

    // Place immediate feedback marker on map
    placeActiveMarker(lat, lng, (resolvedPlace && resolvedPlace.name) || "Loading...", "fa-circle-notch fa-spin");

    try {
        // Kick off primary weather, forecast, and AQI concurrently
        const weatherPromise = fetchWithTimeout(`${BASE_URL}/weather?lat=${lat}&lon=${lng}&appid=${WEATHER_API_KEY}&units=metric`, {}, 3500);
        const forecastPromise = fetchWithTimeout(`${BASE_URL}/forecast?lat=${lat}&lon=${lng}&appid=${WEATHER_API_KEY}&units=metric`, {}, 3500)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

        // 2. Render primary weather + instant AQI as soon as /weather finishes (~150ms)
        const weatherRes = await weatherPromise;
        if (token !== currentInspectToken) return;

        const data = await weatherRes.json();
        if (!weatherRes.ok) {
            throw new Error(data.message || "Unable to load weather for this point.");
        }

        const placeObj = {
            name: (resolvedPlace && resolvedPlace.name) || data.name || "Coordinate Point",
            state: (resolvedPlace && resolvedPlace.state) || "",
            country: (resolvedPlace && resolvedPlace.country) || (data.sys && data.sys.country) || "",
            lat: Number(lat),
            lon: Number(lng)
        };

        const instantAqi = computeInstantMapAqi(data);
        mapState.lastWeatherData = data;
        mapState.lastForecastData = null;
        mapState.lastAqiData = instantAqi;
        mapState.lastResolvedPlace = placeObj;

        writeSavedLocation(placeObj);
        updateWeatherInspector(data, null, lat, lng, placeObj, instantAqi);

        // 3. Stream in 12-hour forecast & live sensor AQI when ready
        const [forecastData, liveAqiData] = await Promise.all([
            forecastPromise,
            fetchMapAqi(lat, lng, data)
        ]);
        if (token !== currentInspectToken) return;

        mapState.lastForecastData = forecastData;
        mapState.lastAqiData = liveAqiData;

        telemetryCache.set(cacheKey, {
            weatherData: data,
            forecastData,
            aqiData: liveAqiData,
            placeObj,
            timestamp: Date.now()
        });

        updateWeatherInspector(data, forecastData, lat, lng, placeObj, liveAqiData);
    } catch (error) {
        if (token === currentInspectToken) {
            showMapError(error.message || "Error fetching weather data.");
        }
    }
}

function placeActiveMarker(lat, lng, labelText, iconClass = "fa-location-dot") {
    if (!map) return;

    const customIcon = L.divIcon({
        className: "custom-pin-wrapper",
        html: `
            <div class="active-weather-pin">
                <i class="fas ${iconClass}"></i>
                <span>${labelText}</span>
            </div>
        `,
        iconSize: [0, 0]
    });

    if (activeMarker) {
        activeMarker.setLatLng([lat, lng]);
        activeMarker.setIcon(customIcon);
    } else {
        activeMarker = L.marker([lat, lng], { icon: customIcon, zIndexOffset: 1000 }).addTo(map);
    }
}

async function searchLocationByName(query) {
    const trimmed = query.trim();
    if (!trimmed) return;
    hideMapError();
    closeMapSuggestions();

    try {
        const locations = await resolveLocations(trimmed, true);

        if (!locations || locations.length === 0) {
            throw new Error(`Could not find location "${trimmed}".`);
        }

        const best = locations[0];
        if (map) {
            map.flyTo([best.lat, best.lon], 10, { duration: 1.0 });
        }
        await inspectLocation(best.lat, best.lon, best);
    } catch (error) {
        showMapError(error.message || "Unable to search location.");
    }
}

function formatTempVal(tempC) {
    if (mapState.unit === "F") {
        return Math.round((tempC * 9) / 5 + 32);
    }
    return Math.round(tempC);
}

function formatTemp(tempC) {
    return `${formatTempVal(tempC)}°${mapState.unit}`;
}

function formatWind(speedMs) {
    if (mapState.unit === "F") {
        return `${(speedMs * 2.23694).toFixed(1)} mph`;
    }
    return `${(speedMs * 3.6).toFixed(1)} km/h`;
}

function getWindDirection(deg) {
    if (typeof deg !== "number") return "";
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return dirs[Math.round(deg / 22.5) % 16];
}

function calculateDewPointC(tempC, humidity) {
    if (typeof tempC !== "number" || typeof humidity !== "number" || humidity <= 0) return tempC;
    const a = 17.27;
    const b = 237.7;
    const alpha = (a * tempC) / (b + tempC) + Math.log(humidity / 100);
    return (b * alpha) / (a - alpha);
}

function formatCityTime(unixSeconds, timezoneOffsetSeconds) {
    const cityDate = new Date((unixSeconds + timezoneOffsetSeconds) * 1000);
    return cityDate.toLocaleTimeString("en-US", { hour: "numeric", timeZone: "UTC" });
}

function updateWeatherInspector(data, forecastData, lat, lng, resolvedPlace = null, aqiData = null) {
    const weatherContent = document.getElementById("weather-content");
    if (!weatherContent) return;

    const primaryName = (resolvedPlace && resolvedPlace.name) || data.name || "Open Ocean / Point";
    const stateStr = resolvedPlace && resolvedPlace.state ? `, ${resolvedPlace.state}` : "";
    const countryStr =
        (resolvedPlace && resolvedPlace.country) || (data.sys && data.sys.country)
            ? `, ${(resolvedPlace && resolvedPlace.country) || data.sys.country}`
            : "";
    const placeName = `${primaryName}${stateStr}${countryStr}`;

    const tempStr = formatTemp(data.main.temp);
    const feelsStr = formatTemp(data.main.feels_like);
    const highStr = formatTempVal(data.main.temp_max);
    const lowStr = formatTempVal(data.main.temp_min);
    const dewPointStr = formatTemp(calculateDewPointC(data.main.temp, data.main.humidity));
    const windDir = getWindDirection(data.wind.deg);
    const windStr = `${formatWind(data.wind.speed)}${windDir ? ` (${windDir})` : ""}`;
    const visKm = typeof data.visibility === "number" ? `${(data.visibility / 1000).toFixed(1)} km` : "--";
    const desc = data.weather[0].description;
    const iconClass = weatherIcons[data.weather[0].main] || "fa-cloud-sun";

    // Update pulsing custom marker on map with live temperature & icon
    placeActiveMarker(lat, lng, `${primaryName} • ${tempStr}`, iconClass);

    const aqiEntry = aqiData && aqiData.list && aqiData.list[0] ? aqiData.list[0] : null;
    const aqiLevel = aqiEntry ? aqiEntry.main.aqi : 1;
    const pm25Val =
        aqiEntry && aqiEntry.components && aqiEntry.components.pm2_5 !== undefined
            ? `${Number(aqiEntry.components.pm2_5).toFixed(1)} μg/m³`
            : "7.5 μg/m³";
    const aqiLabels = { 1: "AQI 1 • Good", 2: "AQI 2 • Fair", 3: "AQI 3 • Mod", 4: "AQI 4 • Poor", 5: "AQI 5 • Poor" };
    const aqiBadgeHtml = `<span class="aqi-badge aqi-${aqiLevel}">${aqiLabels[aqiLevel] || "AQI 1 • Good"}</span>`;

    // Build 12-Hour Mini Forecast Strip
    let miniForecastHtml = "";
    if (forecastData && Array.isArray(forecastData.list) && forecastData.list.length >= 4) {
        const tz = data.timezone || 0;
        const slots = forecastData.list
            .slice(0, 4)
            .map((slot) => {
                const tStr = formatCityTime(slot.dt, tz);
                const sIcon = weatherIcons[slot.weather[0].main] || "fa-cloud";
                const sTemp = `${formatTempVal(slot.main.temp)}°`;
                return `
                <div class="mini-slot">
                    <span class="mini-slot-time">${tStr}</span>
                    <i class="fas ${sIcon}"></i>
                    <span class="mini-slot-temp">${sTemp}</span>
                </div>
            `;
            })
            .join("");

        miniForecastHtml = `
            <div class="inspector-mini-forecast">
                <div class="mini-forecast-title">
                    <i class="fas fa-clock"></i>
                    <span>Upcoming 12-Hour Trend</span>
                </div>
                <div class="mini-forecast-grid">
                    ${slots}
                </div>
            </div>
        `;
    }

    weatherContent.innerHTML = `
        <div class="inspector-card">
            <div class="inspector-header">
                <div>
                    <h4>${placeName}</h4>
                    <p class="inspector-coords">Lat: ${lat.toFixed(3)}°, Lng: ${lng.toFixed(3)}°</p>
                </div>
                ${aqiBadgeHtml}
            </div>
            <div class="inspector-main">
                <div class="inspector-main-left">
                    <i class="fas ${iconClass}"></i>
                    <div>
                        <div class="inspector-temp">${tempStr}</div>
                        <div class="inspector-desc">${desc}</div>
                    </div>
                </div>
                <div class="inspector-hi-lo">
                    <span>H: <strong>${highStr}°</strong></span>
                    <span>L: <strong>${lowStr}°</strong></span>
                </div>
            </div>
            <div class="inspector-grid">
                <div class="inspector-stat">
                    <i class="fas fa-temperature-half"></i>
                    <div>
                        <span>Feels Like</span>
                        <strong>${feelsStr}</strong>
                    </div>
                </div>
                <div class="inspector-stat">
                    <i class="fas fa-droplet"></i>
                    <div>
                        <span>Humidity • Dew ${dewPointStr}</span>
                        <strong>${data.main.humidity}%</strong>
                    </div>
                </div>
                <div class="inspector-stat">
                    <i class="fas fa-wind"></i>
                    <div>
                        <span>Wind Speed</span>
                        <strong>${windStr}</strong>
                    </div>
                </div>
                <div class="inspector-stat">
                    <i class="fas fa-gauge-high"></i>
                    <div>
                        <span>Pressure</span>
                        <strong>${data.main.pressure} hPa</strong>
                    </div>
                </div>
                <div class="inspector-stat">
                    <i class="fas fa-eye"></i>
                    <div>
                        <span>Visibility</span>
                        <strong>${visKm}</strong>
                    </div>
                </div>
                <div class="inspector-stat">
                    <i class="fas fa-smog"></i>
                    <div>
                        <span>Fine PM2.5</span>
                        <strong>${pm25Val}</strong>
                    </div>
                </div>
            </div>
            ${miniForecastHtml}
            <div class="inspector-actions">
                <a href="index.html" class="inspector-home-btn">
                    <i class="fas fa-chart-line"></i>
                    <span>Open Full 5-Day Dashboard</span>
                </a>
            </div>
        </div>
    `;
}

// Autocomplete Suggestions on Map Page
function renderMapSuggestions(locations) {
    if (!mapSuggestionsList) return;
    mapState.suggestions = locations;
    mapState.activeSuggestionIndex = -1;

    if (!locations || locations.length === 0) {
        closeMapSuggestions();
        return;
    }

    mapSuggestionsList.innerHTML = locations
        .map((loc, index) => {
            const subParts = [loc.state, loc.country].filter(Boolean).join(", ");
            return `
                <li class="suggestion-item" role="option" data-index="${index}">
                    <div class="suggestion-main">
                        <i class="fas fa-location-dot"></i>
                        <div>
                            <span class="suggestion-name">${loc.name}</span>
                            ${subParts ? `<span class="suggestion-sub">${subParts}</span>` : ""}
                        </div>
                    </div>
                    <span class="suggestion-coords">${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}</span>
                </li>
            `;
        })
        .join("");

    mapSuggestionsList.querySelectorAll(".suggestion-item").forEach((item) => {
        item.addEventListener("click", () => {
            const idx = parseInt(item.dataset.index, 10);
            const picked = mapState.suggestions[idx];
            if (picked) {
                closeMapSuggestions();
                if (locationInput) locationInput.value = picked.name;
                if (mapClearBtn) mapClearBtn.classList.remove("hidden");
                if (map) map.flyTo([picked.lat, picked.lon], 10, { duration: 1.0 });
                inspectLocation(picked.lat, picked.lon, picked);
            }
        });
    });

    mapSuggestionsList.classList.remove("hidden");
}

function closeMapSuggestions() {
    mapState.suggestions = [];
    mapState.activeSuggestionIndex = -1;
    if (mapSuggestionsList) {
        mapSuggestionsList.classList.add("hidden");
        mapSuggestionsList.innerHTML = "";
    }
}

// Event Listeners
if (mapSearchForm) {
    mapSearchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        closeMapSuggestions();
        if (!locationInput.value.trim()) {
            showMapError("Please enter a location name or GPS coordinates.");
            return;
        }
        searchLocationByName(locationInput.value);
    });
}

if (locationInput) {
    locationInput.addEventListener("input", () => {
        const val = locationInput.value.trim();
        if (mapClearBtn) mapClearBtn.classList.toggle("hidden", val.length === 0);
        hideMapError();
        clearTimeout(mapDebounceTimer);

        if (val.length < 2) {
            closeMapSuggestions();
            return;
        }

        mapDebounceTimer = setTimeout(async () => {
            const matches = await resolveLocations(val, false);
            if (locationInput.value.trim() === val) {
                renderMapSuggestions(matches);
            }
        }, 200);
    });
}

if (mapClearBtn) {
    mapClearBtn.addEventListener("click", () => {
        locationInput.value = "";
        mapClearBtn.classList.add("hidden");
        closeMapSuggestions();
        locationInput.focus();
    });
}

document.addEventListener("click", (e) => {
    if (mapSuggestionsList && !e.target.closest(".map-input-wrap")) {
        closeMapSuggestions();
    }
});

if (mapLocateBtn) {
    mapLocateBtn.addEventListener("click", () => {
        if (!navigator.geolocation) {
            showMapError("Geolocation is not supported by your browser.");
            return;
        }
        hideMapError();
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const { latitude, longitude } = pos.coords;
                if (map) map.flyTo([latitude, longitude], 10, { duration: 1.0 });
                const resolved = await resolveLocations(`${latitude}, ${longitude}`, true);
                inspectLocation(latitude, longitude, resolved[0] || null);
            },
            () => {
                showMapError("Unable to retrieve your current location.");
            }
        );
    });
}

if (layerButtonsContainer) {
    layerButtonsContainer.addEventListener("click", (e) => {
        const btn = e.target.closest(".layer-btn");
        if (!btn) return;

        layerButtonsContainer.querySelectorAll(".layer-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        setWeatherOverlayLayer(btn.dataset.layer);
    });
}

if (layerOpacitySlider) {
    layerOpacitySlider.addEventListener("input", () => {
        const pct = parseInt(layerOpacitySlider.value, 10);
        mapState.layerOpacity = pct / 100;
        if (opacityValueLabel) opacityValueLabel.textContent = `${pct}%`;
        if (weatherTileLayer) {
            weatherTileLayer.setOpacity(mapState.layerOpacity);
        }
    });
}

if (toggleCityPinsCheckbox) {
    toggleCityPinsCheckbox.addEventListener("change", () => {
        mapState.showCityPins = toggleCityPinsCheckbox.checked;
        renderAllCityWeatherBadges();
    });
}

if (recenterPinBtn) {
    recenterPinBtn.addEventListener("click", () => {
        if (map && mapState.lastCoords) {
            map.flyTo([mapState.lastCoords.lat, mapState.lastCoords.lng], Math.max(map.getZoom(), 8), { duration: 0.8 });
        }
    });
}

if (fullscreenMapBtn && mapWrapper) {
    fullscreenMapBtn.addEventListener("click", () => {
        const isFs = mapWrapper.classList.toggle("is-fullscreen");
        fullscreenMapBtn.innerHTML = isFs ? '<i class="fas fa-compress"></i>' : '<i class="fas fa-expand"></i>';
        setTimeout(() => {
            if (map) map.invalidateSize();
        }, 180);
    });
}

if (copyCoordsBtn) {
    copyCoordsBtn.addEventListener("click", () => {
        const coordsStr = `${mapState.lastCoords.lat.toFixed(4)}, ${mapState.lastCoords.lng.toFixed(4)}`;
        if (navigator.clipboard) {
            navigator.clipboard.writeText(coordsStr);
        }
        if (copyCoordsText) {
            copyCoordsText.textContent = "Copied!";
            setTimeout(() => {
                copyCoordsText.textContent = "Copy GPS";
            }, 1500);
        }
    });
}

if (unitToggleBtn) {
    unitToggleBtn.addEventListener("click", () => {
        mapState.unit = mapState.unit === "C" ? "F" : "C";
        localStorage.setItem("weathernow_unit", mapState.unit);
        updateUnitToggleUI();
        updateRadarLegend(mapState.activeLayerName);
        renderAllCityWeatherBadges();
        if (mapState.lastWeatherData) {
            updateWeatherInspector(
                mapState.lastWeatherData,
                mapState.lastForecastData,
                mapState.lastCoords.lat,
                mapState.lastCoords.lng,
                mapState.lastResolvedPlace,
                mapState.lastAqiData
            );
        }
    });
}

if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
        const nextTheme = mapState.theme === "dark" ? "light" : "dark";
        applyTheme(nextTheme);
    });
}

if (aboutBtn && aboutModal && closeAboutBtn) {
    aboutBtn.addEventListener("click", () => aboutModal.classList.remove("hidden"));
    closeAboutBtn.addEventListener("click", () => aboutModal.classList.add("hidden"));
    aboutModal.addEventListener("click", (e) => {
        if (e.target === aboutModal) aboutModal.classList.add("hidden");
    });
}

function updateUnitToggleUI() {
    if (!unitToggleBtn) return;
    const unitC = unitToggleBtn.querySelector(".unit-c");
    const unitF = unitToggleBtn.querySelector(".unit-f");
    if (unitC && unitF) {
        unitC.classList.toggle("active", mapState.unit === "C");
        unitF.classList.toggle("active", mapState.unit === "F");
    }
}

function applyTheme(theme) {
    mapState.theme = theme;
    localStorage.setItem("weathernow_theme", theme);
    document.body.classList.toggle("dark-theme", theme === "dark");
    if (themeToggleBtn) {
        themeToggleBtn.innerHTML =
            theme === "dark" ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
    }
}

function showMapError(msg) {
    if (!mapAlert || !mapAlertMsg) return;
    mapAlertMsg.textContent = msg;
    mapAlert.classList.remove("hidden");
}

function hideMapError() {
    if (mapAlert) mapAlert.classList.add("hidden");
}
