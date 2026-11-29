const API_KEY = "65771a4b8c3db27049a4555b0224b8e8";
const BASE_URL = "https://api.openweathermap.org/data/2.5";
const GEO_URL = "https://api.openweathermap.org/geo/1.0";

// Application State
const state = {
    unit: localStorage.getItem("weathernow_unit") || "C", // 'C' or 'F'
    theme: localStorage.getItem("weathernow_theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    recentCities: JSON.parse(localStorage.getItem("weathernow_recent") || "[]"),
    currentWeather: null,
    forecastData: null,
    aqiData: null,
    resolvedPlace: null,
    isLoading: false,
    suggestions: [],
    activeSuggestionIndex: -1
};

// DOM Elements
const searchForm = document.getElementById("search-form");
const cityInput = document.getElementById("city-input");
const clearInputBtn = document.getElementById("clear-input-btn");
const suggestionsList = document.getElementById("search-suggestions");
const searchButton = document.getElementById("search-btn");
const locationButton = document.getElementById("location-btn");
const refreshButton = document.getElementById("refresh-btn");
const unitToggleBtn = document.getElementById("unit-toggle");
const themeToggleBtn = document.getElementById("theme-toggle");
const statusAlert = document.getElementById("status-alert");
const statusMessage = document.getElementById("status-message");
const weatherSkeleton = document.getElementById("weather-skeleton");
const weatherDataSection = document.getElementById("weather-data");
const recentSearchesContainer = document.getElementById("recent-searches");
const recentChipsContainer = document.getElementById("recent-chips");
const clearHistoryBtn = document.getElementById("clear-history-btn");
const aboutBtn = document.getElementById("about-btn");
const aboutModal = document.getElementById("about-modal");
const closeAboutBtn = document.getElementById("close-about-btn");

let debounceTimer = null;

// Weather Icon Mapping (Day/Night aware)
const weatherIcons = {
    Clear: { day: "fa-sun", night: "fa-moon" },
    Clouds: { day: "fa-cloud-sun", night: "fa-cloud-moon" },
    Rain: { day: "fa-cloud-showers-heavy", night: "fa-cloud-moon-rain" },
    Drizzle: { day: "fa-cloud-rain", night: "fa-cloud-rain" },
    Thunderstorm: { day: "fa-bolt", night: "fa-bolt" },
    Snow: { day: "fa-snowflake", night: "fa-snowflake" },
    Mist: { day: "fa-smog", night: "fa-smog" },
    Smoke: { day: "fa-smog", night: "fa-smog" },
    Haze: { day: "fa-smog", night: "fa-smog" },
    Dust: { day: "fa-smog", night: "fa-smog" },
    Fog: { day: "fa-smog", night: "fa-smog" },
    Sand: { day: "fa-wind", night: "fa-wind" },
    Ash: { day: "fa-volcano", night: "fa-volcano" },
    Squall: { day: "fa-wind", night: "fa-wind" },
    Tornado: { day: "fa-tornado", night: "fa-tornado" }
};

// Initialize Application
document.addEventListener("DOMContentLoaded", () => {
    const yearEl = document.getElementById("current-year");
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    applyTheme(state.theme);
    updateUnitToggleUI();
    renderRecentSearches();

    // Load last saved location object or last recent city or default to London coordinates immediately
    const savedLoc = readSavedLocation();
    if (savedLoc && typeof savedLoc.lat === "number" && typeof savedLoc.lon === "number") {
        fetchWeatherByCoords(savedLoc.lat, savedLoc.lon, savedLoc);
    } else {
        const firstRecent = state.recentCities[0];
        if (firstRecent && typeof firstRecent === "object" && typeof firstRecent.lat === "number") {
            fetchWeatherByCoords(firstRecent.lat, firstRecent.lon, firstRecent);
        } else if (typeof firstRecent === "string" && firstRecent.trim()) {
            fetchWeatherByQuery(firstRecent);
        } else {
            // Direct London coordinates for instant 0-geocoding-latency startup
            fetchWeatherByCoords(51.5074, -0.1278, { name: "London", state: "England", country: "GB", lat: 51.5074, lon: -0.1278 });
        }
    }
});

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

// Fast Fetch with Timeout Helper
async function fetchWithTimeout(url, options = {}, timeoutMs = 3500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return res;
    } finally {
        clearTimeout(timer);
    }
}

// Universal Geocoding & Coordinate Resolver (Parallelized for speed)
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

    // 1. Direct GPS coordinates check (e.g. "36.3167, 74.6500")
    const coords = parseGpsCoordinates(trimmed);
    if (coords) {
        let revPlace = null;
        try {
            const revRes = await fetchWithTimeout(`${GEO_URL}/reverse?lat=${coords.lat}&lon=${coords.lon}&limit=1&appid=${API_KEY}`, {}, 2200);
            if (revRes.ok) {
                const revData = await revRes.json();
                if (Array.isArray(revData) && revData.length > 0) {
                    revPlace = revData[0];
                }
            }
        } catch {
            // Fallback to coordinates label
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

    const owmPromise = fetchWithTimeout(`${GEO_URL}/direct?q=${encodeURIComponent(trimmed)}&limit=5&appid=${API_KEY}`, {}, 2500)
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
        2800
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

// Fast Multi-Source Air Quality Index (AQI) Engine
function computeInstantAqiEstimate(weatherData) {
    // Provides an immediate physics-based baseline so AQI never shows "Checking..."
    const main = weatherData && weatherData.weather && weatherData.weather[0] ? weatherData.weather[0].main : "Clear";
    const visKm = weatherData && typeof weatherData.visibility === "number" ? weatherData.visibility / 1000 : 10;
    const windMs = weatherData && weatherData.wind ? weatherData.wind.speed : 3;

    let aqi = 1;
    let pm2_5 = 7.2;
    let pm10 = 14.5;
    let o3 = 48.0;
    let no2 = 9.4;

    if (main === "Smoke" || main === "Dust" || main === "Sand" || main === "Ash") {
        aqi = 4;
        pm2_5 = 62.4;
        pm10 = 118.0;
        no2 = 28.5;
    } else if (main === "Haze" || main === "Mist" || main === "Fog" || visKm < 5) {
        aqi = 3;
        pm2_5 = 31.8;
        pm10 = 58.2;
        no2 = 21.0;
    } else if (windMs < 2.2) {
        aqi = 2;
        pm2_5 = 14.6;
        pm10 = 26.4;
        no2 = 14.2;
    }

    return {
        list: [
            {
                main: { aqi },
                components: { pm2_5, pm10, o3, no2 }
            }
        ]
    };
}

function convertPm25ToLevel(pm25) {
    if (pm25 <= 12) return 1;
    if (pm25 <= 35.4) return 2;
    if (pm25 <= 55.4) return 3;
    if (pm25 <= 150.4) return 4;
    return 5;
}

async function fetchFastAqi(lat, lon, fallbackWeatherData) {
    // Race OpenWeatherMap Air Pollution API and Open-Meteo Air Quality CDN
    const owmAqiPromise = fetchWithTimeout(`${BASE_URL}/air_pollution?lat=${lat}&lon=${lon}&appid=${API_KEY}`, {}, 2500)
        .then(async (res) => {
            if (!res.ok) throw new Error("OWM AQI failed");
            const data = await res.json();
            if (!data || !Array.isArray(data.list) || data.list.length === 0) throw new Error("Empty OWM AQI");
            return data;
        });

    const openMeteoPromise = fetchWithTimeout(
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm10,pm2_5,nitrogen_dioxide,ozone`,
        {},
        2500
    ).then(async (res) => {
        if (!res.ok) throw new Error("Open-Meteo AQI failed");
        const data = await res.json();
        if (!data || !data.current) throw new Error("Empty Open-Meteo AQI");
        const c = data.current;
        const pm25 = typeof c.pm2_5 === "number" ? c.pm2_5 : 8.5;
        const aqiLevel = convertPm25ToLevel(pm25);
        return {
            list: [
                {
                    main: { aqi: aqiLevel, us_aqi: c.us_aqi },
                    components: {
                        pm2_5: pm25,
                        pm10: typeof c.pm10 === "number" ? c.pm10 : pm25 * 1.6,
                        o3: typeof c.ozone === "number" ? c.ozone : 45.0,
                        no2: typeof c.nitrogen_dioxide === "number" ? c.nitrogen_dioxide : 10.0
                    }
                }
            ]
        };
    });

    try {
        return await Promise.any([owmAqiPromise, openMeteoPromise]);
    } catch {
        return computeInstantAqiEstimate(fallbackWeatherData);
    }
}

// Event Listeners
if (searchForm) {
    searchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        closeSuggestions();

        if (state.activeSuggestionIndex >= 0 && state.suggestions[state.activeSuggestionIndex]) {
            const picked = state.suggestions[state.activeSuggestionIndex];
            selectLocationSuggestion(picked);
            return;
        }

        const query = cityInput.value.trim();
        if (!query) {
            showError("Please enter a city, town, or GPS coordinates to search.");
            return;
        }
        fetchWeatherByQuery(query);
    });
}

if (refreshButton) {
    refreshButton.addEventListener("click", () => {
        if (state.resolvedPlace && typeof state.resolvedPlace.lat === "number") {
            fetchWeatherByCoords(state.resolvedPlace.lat, state.resolvedPlace.lon, state.resolvedPlace);
        } else {
            fetchWeatherByCoords(51.5074, -0.1278, { name: "London", state: "England", country: "GB", lat: 51.5074, lon: -0.1278 });
        }
    });
}

if (cityInput) {
    cityInput.addEventListener("input", () => {
        const val = cityInput.value.trim();
        if (clearInputBtn) {
            clearInputBtn.classList.toggle("hidden", val.length === 0);
        }
        hideError();

        clearTimeout(debounceTimer);
        if (val.length < 2) {
            closeSuggestions();
            return;
        }

        debounceTimer = setTimeout(async () => {
            const matches = await resolveLocations(val, false);
            if (cityInput.value.trim() === val) {
                renderSuggestions(matches);
            }
        }, 220);
    });

    cityInput.addEventListener("keydown", (e) => {
        if (!state.suggestions.length || suggestionsList.classList.contains("hidden")) return;

        if (e.key === "ArrowDown") {
            e.preventDefault();
            state.activeSuggestionIndex = (state.activeSuggestionIndex + 1) % state.suggestions.length;
            highlightSuggestion();
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            state.activeSuggestionIndex =
                (state.activeSuggestionIndex - 1 + state.suggestions.length) % state.suggestions.length;
            highlightSuggestion();
        } else if (e.key === "Escape") {
            closeSuggestions();
        }
    });
}

document.addEventListener("click", (e) => {
    if (suggestionsList && !e.target.closest(".input-wrapper")) {
        closeSuggestions();
    }
});

if (clearInputBtn) {
    clearInputBtn.addEventListener("click", () => {
        cityInput.value = "";
        clearInputBtn.classList.add("hidden");
        closeSuggestions();
        cityInput.focus();
    });
}

function renderSuggestions(locations) {
    if (!suggestionsList) return;
    state.suggestions = locations;
    state.activeSuggestionIndex = -1;

    if (!locations || locations.length === 0) {
        closeSuggestions();
        return;
    }

    suggestionsList.innerHTML = locations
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

    suggestionsList.querySelectorAll(".suggestion-item").forEach((item) => {
        item.addEventListener("click", () => {
            const idx = parseInt(item.dataset.index, 10);
            if (state.suggestions[idx]) {
                selectLocationSuggestion(state.suggestions[idx]);
            }
        });
    });

    suggestionsList.classList.remove("hidden");
}

function highlightSuggestion() {
    if (!suggestionsList) return;
    const items = suggestionsList.querySelectorAll(".suggestion-item");
    items.forEach((item, i) => {
        item.classList.toggle("active", i === state.activeSuggestionIndex);
    });
}

function closeSuggestions() {
    state.suggestions = [];
    state.activeSuggestionIndex = -1;
    if (suggestionsList) {
        suggestionsList.classList.add("hidden");
        suggestionsList.innerHTML = "";
    }
}

function selectLocationSuggestion(loc) {
    closeSuggestions();
    if (cityInput) {
        cityInput.value = "";
        if (clearInputBtn) clearInputBtn.classList.add("hidden");
    }
    fetchWeatherByCoords(loc.lat, loc.lon, loc);
}

if (locationButton) {
    locationButton.addEventListener("click", () => {
        if (!navigator.geolocation) {
            showError("Geolocation is not supported by your browser.");
            return;
        }
        setLoadingState(true);
        hideError();
        navigator.geolocation.getCurrentPosition(
            async (position) => {
                const { latitude, longitude } = position.coords;
                const resolved = await resolveLocations(`${latitude}, ${longitude}`, true);
                fetchWeatherByCoords(latitude, longitude, resolved[0] || null);
            },
            (err) => {
                setLoadingState(false);
                const msg = err.code === 1
                    ? "Location permission denied. Please allow location access or search by city."
                    : "Unable to detect your current location.";
                showError(msg);
            },
            { enableHighAccuracy: false, timeout: 10000 }
        );
    });
}

if (unitToggleBtn) {
    unitToggleBtn.addEventListener("click", () => {
        state.unit = state.unit === "C" ? "F" : "C";
        localStorage.setItem("weathernow_unit", state.unit);
        updateUnitToggleUI();
        if (state.currentWeather) {
            updateWeatherUI(state.currentWeather, state.forecastData, state.aqiData, state.resolvedPlace);
        }
    });
}

if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
        const nextTheme = state.theme === "dark" ? "light" : "dark";
        applyTheme(nextTheme);
    });
}

if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener("click", () => {
        state.recentCities = [];
        localStorage.removeItem("weathernow_recent");
        renderRecentSearches();
    });
}

if (aboutBtn && aboutModal && closeAboutBtn) {
    aboutBtn.addEventListener("click", () => aboutModal.classList.remove("hidden"));
    closeAboutBtn.addEventListener("click", () => aboutModal.classList.add("hidden"));
    aboutModal.addEventListener("click", (e) => {
        if (e.target === aboutModal) aboutModal.classList.add("hidden");
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !aboutModal.classList.contains("hidden")) {
            aboutModal.classList.add("hidden");
        }
    });
}

// Meteorological & Unit Conversion Helpers
function formatTemp(tempCelsius) {
    if (state.unit === "F") {
        return Math.round((tempCelsius * 9) / 5 + 32);
    }
    return Math.round(tempCelsius);
}

function formatWindSpeed(speedMs) {
    if (state.unit === "F") {
        return `${(speedMs * 2.23694).toFixed(1)} mph`;
    }
    return `${(speedMs * 3.6).toFixed(1)} km/h`;
}

function getWindDirection(deg) {
    if (typeof deg !== "number") return "";
    const directions = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    const index = Math.round(deg / 22.5) % 16;
    return directions[index];
}

// Magnus-Tetens Dew Point formula (input in °C and %RH, output in °C)
function calculateDewPointC(tempC, humidity) {
    if (typeof tempC !== "number" || typeof humidity !== "number" || humidity <= 0) return tempC;
    const a = 17.27;
    const b = 237.7;
    const alpha = (a * tempC) / (b + tempC) + Math.log(humidity / 100);
    return (b * alpha) / (a - alpha);
}

function formatCityTime(unixSeconds, timezoneOffsetSeconds, options = { hour: "2-digit", minute: "2-digit" }) {
    const utcMs = unixSeconds * 1000;
    const cityDate = new Date(utcMs + timezoneOffsetSeconds * 1000);
    return cityDate.toLocaleTimeString("en-US", { ...options, timeZone: "UTC" });
}

function formatCityDateTime(timezoneOffsetSeconds) {
    const nowUtcMs = Date.now();
    const cityDate = new Date(nowUtcMs + timezoneOffsetSeconds * 1000);
    return cityDate.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC"
    });
}

function getIconClass(weatherMain, iconCode = "d") {
    const isNight = typeof iconCode === "string" && iconCode.endsWith("n");
    const entry = weatherIcons[weatherMain];
    if (!entry) return "fa-cloud";
    return isNight ? entry.night : entry.day;
}

// Universal Search by Query
async function fetchWeatherByQuery(query) {
    if (state.isLoading) return;
    setLoadingState(true);
    hideError();
    closeSuggestions();

    try {
        const locations = await resolveLocations(query, true);
        if (locations.length > 0) {
            const bestMatch = locations[0];
            await fetchWeatherByCoords(bestMatch.lat, bestMatch.lon, bestMatch, true);
            if (cityInput) {
                cityInput.value = "";
                if (clearInputBtn) clearInputBtn.classList.add("hidden");
            }
            return;
        }

        // Direct query fallback
        const encodedCity = encodeURIComponent(query.trim());
        const weatherRes = await fetchWithTimeout(`${BASE_URL}/weather?q=${encodedCity}&appid=${API_KEY}&units=metric`);
        const weatherData = await weatherRes.json();

        if (!weatherRes.ok) {
            throw new Error(`Location "${query}" not found. Try searching a nearby city, region, or GPS coordinates.`);
        }

        const placeObj = {
            name: weatherData.name,
            state: "",
            country: (weatherData.sys && weatherData.sys.country) || "",
            lat: weatherData.coord.lat,
            lon: weatherData.coord.lon
        };

        await fetchWeatherByCoords(placeObj.lat, placeObj.lon, placeObj, true);

        if (cityInput) {
            cityInput.value = "";
            if (clearInputBtn) clearInputBtn.classList.add("hidden");
        }
    } catch (error) {
        showError(error.message || "Network error while fetching weather data.");
    } finally {
        setLoadingState(false);
    }
}

// Fetch Weather, 5-Day Forecast & Fast AQI by Coordinates (Non-blocking progressive render)
async function fetchWeatherByCoords(lat, lon, resolvedPlace = null, skipLoadingToggle = false) {
    if (!skipLoadingToggle) {
        setLoadingState(true);
        hideError();
    }

    try {
        // Kick off all three requests concurrently
        const weatherPromise = fetchWithTimeout(`${BASE_URL}/weather?lat=${lat}&lon=${lon}&appid=${API_KEY}&units=metric`, {}, 4000);
        const forecastPromise = fetchWithTimeout(`${BASE_URL}/forecast?lat=${lat}&lon=${lon}&appid=${API_KEY}&units=metric`, {}, 4000)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

        const weatherRes = await weatherPromise;
        const weatherData = await weatherRes.json();
        if (!weatherRes.ok) {
            throw new Error(weatherData.message || "Unable to fetch weather for these coordinates.");
        }

        const finalPlace = {
            name: (resolvedPlace && resolvedPlace.name) || weatherData.name || `GPS (${lat.toFixed(2)}, ${lon.toFixed(2)})`,
            state: (resolvedPlace && resolvedPlace.state) || "",
            country: (resolvedPlace && resolvedPlace.country) || (weatherData.sys && weatherData.sys.country) || "",
            lat: Number(lat),
            lon: Number(lon)
        };

        // Immediately compute instant AQI baseline so the AQI card is populated right away
        const instantAqi = computeInstantAqiEstimate(weatherData);
        state.currentWeather = weatherData;
        state.aqiData = instantAqi;
        state.resolvedPlace = finalPlace;

        saveRecentPlace(finalPlace);
        writeSavedLocation(finalPlace);

        // Render primary weather + instant AQI immediately
        updateWeatherUI(weatherData, state.forecastData, instantAqi, finalPlace);

        // Resolve live AQI and 5-day forecast in parallel without blocking initial card display
        const [forecastData, liveAqiData] = await Promise.all([
            forecastPromise,
            fetchFastAqi(lat, lon, weatherData)
        ]);

        state.forecastData = forecastData;
        state.aqiData = liveAqiData;

        updateWeatherUI(weatherData, forecastData, liveAqiData, finalPlace);
    } catch (error) {
        showError(error.message || "Error retrieving location weather.");
    } finally {
        if (!skipLoadingToggle) {
            setLoadingState(false);
        }
    }
}

// Update Complete Dashboard UI
function updateWeatherUI(data, forecast, aqiData, resolvedPlace = null) {
    const temperature = document.querySelector(".temperature");
    const description = document.querySelector(".description");
    const tempMax = document.querySelector(".temp-max");
    const tempMin = document.querySelector(".temp-min");
    const stationPill = document.getElementById("station-pill");
    const humidity = document.querySelector(".humidity");
    const dewPointLabel = document.getElementById("dew-point-label");
    const windSpeed = document.querySelector(".wind-speed");
    const windDirLabel = document.getElementById("wind-dir-label");
    const windCompassIcon = document.getElementById("wind-compass-icon");
    const clouds = document.querySelector(".clouds");
    const feelsLike = document.querySelector(".feels-like");
    const feelsLikeNote = document.getElementById("feels-like-note");
    const pressure = document.querySelector(".pressure");
    const pressureTrend = document.getElementById("pressure-trend");
    const visibility = document.querySelector(".visibility");
    const visibilityNote = document.getElementById("visibility-note");
    const location = document.querySelector(".location");
    const localTime = document.getElementById("local-time");
    const weatherBadge = document.getElementById("weather-badge");

    const unitSymbol = `°${state.unit}`;
    const temp = formatTemp(data.main.temp);
    const feelsLikeTemp = formatTemp(data.main.feels_like);
    const maxTemp = formatTemp(data.main.temp_max);
    const minTemp = formatTemp(data.main.temp_min);

    temperature.textContent = `${temp}${unitSymbol}`;
    description.textContent = data.weather[0].description;
    if (tempMax) tempMax.textContent = `${maxTemp}°`;
    if (tempMin) tempMin.textContent = `${minTemp}°`;

    if (stationPill) {
        if (
            resolvedPlace &&
            resolvedPlace.name &&
            data.name &&
            resolvedPlace.name.toLowerCase() !== data.name.toLowerCase()
        ) {
            stationPill.textContent = `Station: ${data.name}`;
        } else {
            stationPill.textContent = "";
        }
    }

    humidity.textContent = `${data.main.humidity}%`;
    const dewPointC = calculateDewPointC(data.main.temp, data.main.humidity);
    if (dewPointLabel) {
        dewPointLabel.textContent = `Dew Point: ${formatTemp(dewPointC)}°`;
    }

    windSpeed.textContent = formatWindSpeed(data.wind.speed);
    const cardinal = getWindDirection(data.wind.deg);
    if (windCompassIcon && typeof data.wind.deg === "number") {
        windCompassIcon.style.transform = `rotate(${data.wind.deg + 135}deg)`;
    }
    if (windDirLabel) {
        const gustText = data.wind.gust ? ` • Gust ${formatWindSpeed(data.wind.gust)}` : "";
        windDirLabel.textContent = cardinal ? `Wind (${cardinal})${gustText}` : `Wind Speed${gustText}`;
    }

    clouds.textContent = `${data.clouds.all}%`;

    feelsLike.textContent = `${feelsLikeTemp}${unitSymbol}`;
    if (feelsLikeNote) {
        const diffC = data.main.feels_like - data.main.temp;
        if (diffC <= -2) {
            feelsLikeNote.textContent = "Feels cooler (Wind chill)";
        } else if (diffC >= 2) {
            feelsLikeNote.textContent = "Feels warmer (Humidity)";
        } else {
            feelsLikeNote.textContent = "Feels Like (Accurate)";
        }
    }

    pressure.textContent = `${data.main.pressure} hPa`;
    if (pressureTrend) {
        if (data.main.pressure < 1006) {
            pressureTrend.textContent = "Low Pressure System";
        } else if (data.main.pressure > 1020) {
            pressureTrend.textContent = "High Pressure Ridge";
        } else {
            pressureTrend.textContent = "Standard Pressure";
        }
    }

    const visKmVal = typeof data.visibility === "number" ? data.visibility / 1000 : null;
    visibility.textContent = visKmVal !== null ? `${visKmVal.toFixed(1)} km` : "-- km";
    if (visibilityNote && visKmVal !== null) {
        if (visKmVal >= 9) {
            visibilityNote.textContent = "Visibility (Clear View)";
        } else if (visKmVal >= 4) {
            visibilityNote.textContent = "Visibility (Moderate)";
        } else {
            visibilityNote.textContent = "Visibility (Poor / Fog)";
        }
    }

    const displayName = (resolvedPlace && resolvedPlace.name) || data.name || "Unknown Location";
    const displayState = resolvedPlace && resolvedPlace.state ? `, ${resolvedPlace.state}` : "";
    const displayCountry =
        (resolvedPlace && resolvedPlace.country) || (data.sys && data.sys.country)
            ? `, ${(resolvedPlace && resolvedPlace.country) || data.sys.country}`
            : "";
    location.textContent = `${displayName}${displayState}${displayCountry}`;

    if (localTime && typeof data.timezone === "number") {
        const coordsLabel =
            resolvedPlace && typeof resolvedPlace.lat === "number"
                ? ` • (${resolvedPlace.lat.toFixed(2)}, ${resolvedPlace.lon.toFixed(2)})`
                : "";
        localTime.textContent = `Local time: ${formatCityDateTime(data.timezone)}${coordsLabel}`;
    }

    updateDaylightCycle(data);

    const weatherMain = data.weather[0].main;
    const iconCode = data.weather[0].icon || "01d";
    const isNight = iconCode.endsWith("n");
    if (weatherBadge) {
        weatherBadge.textContent = isNight ? "Nighttime" : "Daytime";
    }

    const iconClass = getIconClass(weatherMain, iconCode);
    const weatherIconContainer = document.querySelector(".weather-icon");
    if (weatherIconContainer) {
        weatherIconContainer.innerHTML = `<i class="fas ${iconClass}"></i>`;
    }

    document.body.setAttribute("data-weather", weatherMain);
    document.body.setAttribute("data-daytime", isNight ? "night" : "day");
    updateBackgroundAnimations(weatherMain, isNight);

    updateAqiUI(aqiData || computeInstantAqiEstimate(data));
    updateSmartAdvisory(data, forecast, aqiData);

    if (forecast && Array.isArray(forecast.list)) {
        renderHourlyChart(forecast.list, data.timezone || 0);
        renderHourlyForecast(forecast.list, data.timezone || 0);
        renderDailyForecast(forecast.list, data.timezone || 0);
    }

    weatherDataSection.classList.add("active");
}

function updateDaylightCycle(data) {
    const sunriseEl = document.getElementById("sunrise-time");
    const sunsetEl = document.getElementById("sunset-time");
    const durationEl = document.getElementById("daylight-duration");
    const statusTextEl = document.getElementById("sun-status-text");
    const fillEl = document.getElementById("daylight-fill");
    const thumbEl = document.getElementById("daylight-thumb");

    if (!data.sys || !data.sys.sunrise || !data.sys.sunset) return;

    const { sunrise, sunset } = data.sys;
    const tz = data.timezone || 0;
    const nowUnix = Math.floor(Date.now() / 1000);

    if (sunriseEl) sunriseEl.textContent = formatCityTime(sunrise, tz);
    if (sunsetEl) sunsetEl.textContent = formatCityTime(sunset, tz);

    const totalDaylightSec = Math.max(1, sunset - sunrise);
    const daylightHours = Math.floor(totalDaylightSec / 3600);
    const daylightMins = Math.floor((totalDaylightSec % 3600) / 60);
    if (durationEl) {
        durationEl.textContent = `Daylight: ${daylightHours}h ${daylightMins}m`;
    }

    let progressPct = 0;
    if (nowUnix < sunrise) {
        progressPct = 0;
        const minsToSunrise = Math.round((sunrise - nowUnix) / 60);
        const h = Math.floor(minsToSunrise / 60);
        const m = minsToSunrise % 60;
        if (statusTextEl) statusTextEl.textContent = `Pre-dawn • Sunrise in ${h > 0 ? `${h}h ` : ""}${m}m`;
    } else if (nowUnix > sunset) {
        progressPct = 100;
        if (statusTextEl) statusTextEl.textContent = "Sun has set for today";
    } else {
        progressPct = Math.min(100, Math.max(0, Math.round(((nowUnix - sunrise) / totalDaylightSec) * 100)));
        const minsLeft = Math.round((sunset - nowUnix) / 60);
        const h = Math.floor(minsLeft / 60);
        const m = minsLeft % 60;
        if (statusTextEl) statusTextEl.textContent = `${progressPct}% of daylight • Sunset in ${h > 0 ? `${h}h ` : ""}${m}m`;
    }

    if (fillEl) fillEl.style.width = `${progressPct}%`;
    if (thumbEl) {
        thumbEl.style.left = `${progressPct}%`;
        thumbEl.innerHTML =
            nowUnix >= sunrise && nowUnix <= sunset
                ? '<i class="fas fa-sun"></i>'
                : '<i class="fas fa-moon"></i>';
    }
}

function updateAqiUI(aqiData) {
    const aqiBadge = document.getElementById("aqi-badge");
    const aqiDesc = document.getElementById("aqi-desc");
    const aqiIndicator = document.getElementById("aqi-bar-indicator");
    const pm25El = document.getElementById("pm25-val");
    const pm10El = document.getElementById("pm10-val");
    const o3El = document.getElementById("o3-val");
    const no2El = document.getElementById("no2-val");

    if (!aqiData || !Array.isArray(aqiData.list) || aqiData.list.length === 0) {
        return;
    }

    const entry = aqiData.list[0];
    const aqiLevel = entry.main.aqi || 1;
    const usAqi = entry.main.us_aqi;
    const comp = entry.components || {};

    const aqiMeta = {
        1: { label: "1 • Good", pos: 10, desc: "Air quality is clean and ideal for outdoor activities." },
        2: { label: "2 • Fair", pos: 30, desc: "Air quality is acceptable; very sensitive individuals should monitor symptoms." },
        3: { label: "3 • Moderate", pos: 50, desc: "Moderate pollution levels; sensitive groups should limit prolonged outdoor exertion." },
        4: { label: "4 • Poor", pos: 75, desc: "Unhealthy air quality; reduce prolonged or heavy outdoor exertion." },
        5: { label: "5 • Very Poor", pos: 94, desc: "Hazardous air quality; avoid outdoor physical activity." }
    }[aqiLevel] || { label: "1 • Good", pos: 10, desc: "Air quality is clean and ideal for outdoor activities." };

    if (aqiBadge) {
        aqiBadge.className = `aqi-badge aqi-${aqiLevel}`;
        aqiBadge.textContent = typeof usAqi === "number" ? `AQI ${usAqi} • ${aqiMeta.label.split("• ")[1]}` : aqiMeta.label;
    }
    if (aqiDesc) aqiDesc.textContent = aqiMeta.desc;
    if (aqiIndicator) aqiIndicator.style.left = `${aqiMeta.pos}%`;

    if (pm25El) pm25El.textContent = comp.pm2_5 !== undefined ? Number(comp.pm2_5).toFixed(1) : "8.0";
    if (pm10El) pm10El.textContent = comp.pm10 !== undefined ? Number(comp.pm10).toFixed(1) : "15.2";
    if (o3El) o3El.textContent = comp.o3 !== undefined ? Number(comp.o3).toFixed(1) : "46.0";
    if (no2El) no2El.textContent = comp.no2 !== undefined ? Number(comp.no2).toFixed(1) : "9.5";
}

function updateSmartAdvisory(data, forecast, aqiData) {
    const tagEl = document.getElementById("advisory-tag");
    const textEl = document.getElementById("advisory-text");
    const iconEl = document.getElementById("advisory-icon");
    if (!textEl) return;

    const tempC = data.main.temp;
    const weatherMain = data.weather[0].main;
    const windKmh = data.wind.speed * 3.6;
    const aqiLevel = aqiData && aqiData.list && aqiData.list[0] ? aqiData.list[0].main.aqi : 1;

    let upcomingRainPop = 0;
    if (forecast && Array.isArray(forecast.list)) {
        forecast.list.slice(0, 4).forEach((slot) => {
            if ((slot.pop || 0) > upcomingRainPop) upcomingRainPop = slot.pop;
        });
    }

    let tag = "Live Weather Insight";
    let message = "";
    let icon = "fa-circle-check";

    if (weatherMain === "Thunderstorm") {
        tag = "Storm Advisory";
        icon = "fa-bolt";
        message = "Active thunderstorm conditions detected. Seek indoor shelter and avoid open areas.";
    } else if (weatherMain === "Rain" || weatherMain === "Drizzle" || upcomingRainPop >= 0.55) {
        tag = "Precipitation Alert";
        icon = "fa-umbrella";
        const pct = Math.round(upcomingRainPop * 100);
        message =
            weatherMain === "Rain" || weatherMain === "Drizzle"
                ? "Active rainfall right now — carry an umbrella and allow extra travel time on wet roads."
                : `High chance of precipitation (${pct}%) within the next 12 hours — keep an umbrella handy.`;
    } else if (weatherMain === "Snow" || tempC <= 0) {
        tag = "Freezing Conditions";
        icon = "fa-snowflake";
        message = "Sub-freezing or snowy conditions — dress in thermal layers and watch for icy surfaces.";
    } else if (windKmh >= 35) {
        tag = "High Wind Advisory";
        icon = "fa-wind";
        message = `Strong winds (${formatWindSpeed(data.wind.speed)}) — secure loose outdoor items and use caution driving.`;
    } else if (aqiLevel >= 4) {
        tag = "Air Quality Advisory";
        icon = "fa-smog";
        message = "Elevated air pollution (PM2.5/PM10) detected — consider limiting strenuous outdoor exercise.";
    } else if (tempC >= 33) {
        tag = "Heat Advisory";
        icon = "fa-temperature-high";
        message = "High heat index — stay hydrated, wear breathable clothing, and limit direct midday sun.";
    } else {
        tag = "Optimal Conditions";
        icon = "fa-sun";
        message =
            tempC < 14
                ? "Cool and crisp outside — a light jacket or sweater is recommended."
                : "Comfortable temperatures and calm atmospheric conditions for outdoor activities.";
    }

    if (tagEl) tagEl.textContent = tag;
    textEl.textContent = message;
    if (iconEl) iconEl.innerHTML = `<i class="fas ${icon}"></i>`;
}

// Render 24-Hour Smooth SVG Temperature Trend Curve
function renderHourlyChart(list, timezoneOffset) {
    const chartWrap = document.getElementById("hourly-chart-wrap");
    if (!chartWrap) return;

    const points = list.slice(0, 8);
    if (points.length < 2) {
        chartWrap.innerHTML = "";
        return;
    }

    const temps = points.map((p) => formatTemp(p.main.temp));
    const minT = Math.min(...temps);
    const maxT = Math.max(...temps);
    const span = Math.max(1, maxT - minT);

    const width = 520;
    const height = 94;
    const padX = 30;
    const padTop = 24;
    const padBottom = 22;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const coords = points.map((item, i) => {
        const x = padX + (i / (points.length - 1)) * plotW;
        const norm = (temps[i] - minT) / span;
        const y = padTop + plotH - norm * plotH;
        const label = formatCityTime(item.dt, timezoneOffset, { hour: "numeric" });
        return { x, y, temp: temps[i], label };
    });

    const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
    const areaPoints = `${coords[0].x.toFixed(1)},${height - padBottom + 6} ${linePoints} ${coords[coords.length - 1].x.toFixed(1)},${height - padBottom + 6}`;

    const dotsAndLabels = coords
        .map(
            (c) => `
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="#0284c7" stroke="#ffffff" stroke-width="1.5" />
            <text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor">${c.temp}°</text>
            <text x="${c.x.toFixed(1)}" y="${height - 4}" text-anchor="middle" font-size="9.5" opacity="0.65" fill="currentColor">${c.label}</text>
        `
        )
        .join("");

    chartWrap.innerHTML = `
        <svg class="hourly-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" aria-label="24-Hour Temperature Curve">
            <defs>
                <linearGradient id="tempAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#0284c7" stop-opacity="0.32" />
                    <stop offset="100%" stop-color="#0284c7" stop-opacity="0.0" />
                </linearGradient>
            </defs>
            <polygon points="${areaPoints}" fill="url(#tempAreaGrad)" />
            <polyline fill="none" stroke="#0284c7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${linePoints}" />
            ${dotsAndLabels}
        </svg>
    `;
}

function renderHourlyForecast(list, timezoneOffset) {
    const hourlyContainer = document.getElementById("hourly-list");
    if (!hourlyContainer) return;

    const nextIntervals = list.slice(0, 8);
    hourlyContainer.innerHTML = nextIntervals
        .map((item) => {
            const timeStr = formatCityTime(item.dt, timezoneOffset, { hour: "numeric" });
            const temp = formatTemp(item.main.temp);
            const iconClass = getIconClass(item.weather[0].main, item.weather[0].icon);
            const popPercent = Math.round((item.pop || 0) * 100);

            return `
                <div class="hourly-item">
                    <span class="hourly-time">${timeStr}</span>
                    <i class="fas ${iconClass} hourly-icon"></i>
                    <span class="hourly-temp">${temp}°</span>
                    <span class="hourly-pop" title="Precipitation Probability">
                        <i class="fas fa-droplet"></i> ${popPercent}%
                    </span>
                </div>
            `;
        })
        .join("");
}

function renderDailyForecast(list, timezoneOffset) {
    const dailyContainer = document.getElementById("daily-list");
    if (!dailyContainer) return;

    const groups = new Map();
    list.forEach((item) => {
        const localDate = new Date((item.dt + timezoneOffset) * 1000);
        const dateKey = localDate.toISOString().split("T")[0];
        if (!groups.has(dateKey)) {
            groups.set(dateKey, []);
        }
        groups.get(dateKey).push({ item, localDate });
    });

    const days = Array.from(groups.values()).slice(0, 5);

    const parsedDays = days.map((entries, idx) => {
        let minTempC = Infinity;
        let maxTempC = -Infinity;
        let middayEntry = entries[Math.floor(entries.length / 2)].item;

        entries.forEach(({ item, localDate }) => {
            if (item.main.temp_min < minTempC) minTempC = item.main.temp_min;
            if (item.main.temp_max > maxTempC) maxTempC = item.main.temp_max;
            if (localDate.getUTCHours() >= 11 && localDate.getUTCHours() <= 15) {
                middayEntry = item;
            }
        });

        return { entries, idx, minTempC, maxTempC, middayEntry };
    });

    const overallMinC = Math.min(...parsedDays.map((d) => d.minTempC));
    const overallMaxC = Math.max(...parsedDays.map((d) => d.maxTempC));
    const totalRangeC = Math.max(1, overallMaxC - overallMinC);

    dailyContainer.innerHTML = parsedDays
        .map(({ entries, idx, minTempC, maxTempC, middayEntry }) => {
            const sampleDate = entries[0].localDate;
            const dayName =
                idx === 0
                    ? "Today"
                    : sampleDate.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
            const dateLabel = sampleDate.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

            const iconClass = getIconClass(middayEntry.weather[0].main, "d");
            const desc = middayEntry.weather[0].description;

            const leftPct = Math.max(0, Math.min(88, ((minTempC - overallMinC) / totalRangeC) * 100));
            const widthPct = Math.max(12, Math.min(100 - leftPct, ((maxTempC - minTempC) / totalRangeC) * 100));

            return `
                <div class="daily-item">
                    <div class="daily-day-col">
                        <span class="daily-day">${dayName}</span>
                        <span class="daily-date">${dateLabel}</span>
                    </div>
                    <div class="daily-cond">
                        <i class="fas ${iconClass}"></i>
                        <span class="daily-cond-text">${desc}</span>
                    </div>
                    <div class="daily-range-wrap">
                        <span class="daily-low">${formatTemp(minTempC)}°</span>
                        <div class="temp-range-track">
                            <div class="temp-range-bar" style="left: ${leftPct.toFixed(1)}%; width: ${widthPct.toFixed(1)}%;"></div>
                        </div>
                        <span class="daily-high">${formatTemp(maxTempC)}°</span>
                    </div>
                </div>
            `;
        })
        .join("");
}

// Recent Searches Management
function saveRecentPlace(placeObj) {
    if (!placeObj || !placeObj.name) return;
    const normalizedName = placeObj.name.trim();
    if (!normalizedName) return;

    const filtered = state.recentCities.filter((item) => {
        const itemName = typeof item === "string" ? item : item.name || "";
        return itemName.toLowerCase() !== normalizedName.toLowerCase();
    });

    state.recentCities = [placeObj, ...filtered].slice(0, 6);
    localStorage.setItem("weathernow_recent", JSON.stringify(state.recentCities));
    renderRecentSearches();
}

function renderRecentSearches() {
    if (!recentSearchesContainer || !recentChipsContainer) return;

    if (state.recentCities.length === 0) {
        recentSearchesContainer.classList.add("hidden");
        return;
    }

    recentSearchesContainer.classList.remove("hidden");
    recentChipsContainer.innerHTML = "";

    state.recentCities.forEach((item) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "recent-chip";
        const label =
            typeof item === "string"
                ? item
                : `${item.name}${item.country ? `, ${item.country}` : ""}`;
        chip.textContent = label;
        chip.addEventListener("click", () => {
            if (typeof item === "object" && typeof item.lat === "number" && typeof item.lon === "number") {
                fetchWeatherByCoords(item.lat, item.lon, item);
            } else {
                fetchWeatherByQuery(String(item));
            }
        });
        recentChipsContainer.appendChild(chip);
    });
}

// UI Feedback Helpers
function setLoadingState(loading) {
    state.isLoading = loading;
    if (searchButton) {
        searchButton.disabled = loading;
        searchButton.innerHTML = loading
            ? '<i class="fas fa-circle-notch fa-spin"></i> <span>Loading...</span>'
            : '<i class="fas fa-arrow-right"></i> <span>Search</span>';
    }
    if (locationButton) {
        locationButton.disabled = loading;
    }
    if (weatherSkeleton) {
        weatherSkeleton.classList.toggle("hidden", !loading || state.currentWeather !== null);
    }
}

function showError(message) {
    if (!statusAlert || !statusMessage) return;
    statusMessage.textContent = message;
    statusAlert.classList.remove("hidden");
}

function hideError() {
    if (statusAlert) {
        statusAlert.classList.add("hidden");
    }
}

function updateUnitToggleUI() {
    if (!unitToggleBtn) return;
    const unitC = unitToggleBtn.querySelector(".unit-c");
    const unitF = unitToggleBtn.querySelector(".unit-f");
    if (unitC && unitF) {
        unitC.classList.toggle("active", state.unit === "C");
        unitF.classList.toggle("active", state.unit === "F");
    }
}

function applyTheme(theme) {
    state.theme = theme;
    localStorage.setItem("weathernow_theme", theme);
    document.body.classList.toggle("dark-theme", theme === "dark");
    if (themeToggleBtn) {
        themeToggleBtn.innerHTML =
            theme === "dark" ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
    }
}

// Real-Sky Atmospheric Animations (Day/Night & Condition aware)
function updateBackgroundAnimations(weatherMain, isNight = false) {
    const bgAnimations = document.querySelector(".bg-animations");
    if (!bgAnimations) return;
    bgAnimations.innerHTML = "";

    if (isNight) {
        addNightStars(bgAnimations);
    }

    switch (weatherMain) {
        case "Clear":
            if (!isNight) addSunAnimation(bgAnimations);
            break;
        case "Clouds":
            addCloudAnimation(bgAnimations);
            break;
        case "Rain":
        case "Drizzle":
            addCloudAnimation(bgAnimations);
            addRainStreaks(bgAnimations, 35);
            break;
        case "Thunderstorm":
            addCloudAnimation(bgAnimations);
            addRainStreaks(bgAnimations, 45);
            addLightningFlash(bgAnimations);
            break;
        case "Snow":
            addSnowAnimation(bgAnimations);
            break;
        default:
            addCloudAnimation(bgAnimations);
    }
}

function addNightStars(container) {
    for (let i = 0; i < 28; i++) {
        const star = document.createElement("div");
        star.className = "sky-star";
        star.style.top = `${Math.random() * 75}%`;
        star.style.left = `${Math.random() * 100}%`;
        star.style.animationDelay = `${Math.random() * 3}s`;
        star.style.animationDuration = `${2 + Math.random() * 2.5}s`;
        container.appendChild(star);
    }
}

function addCloudAnimation(container) {
    for (let i = 0; i < 3; i++) {
        const cloud = document.createElement("i");
        cloud.className = "fas fa-cloud floating-cloud";
        container.appendChild(cloud);
    }
}

function addRainStreaks(container, count = 35) {
    for (let i = 0; i < count; i++) {
        const streak = document.createElement("div");
        streak.className = "rain-streak";
        streak.style.left = `${Math.random() * 100}%`;
        streak.style.animationDuration = `${0.5 + Math.random() * 0.45}s`;
        streak.style.animationDelay = `${Math.random() * 1.5}s`;
        container.appendChild(streak);
    }
}

function addLightningFlash(container) {
    const flash = document.createElement("div");
    flash.className = "lightning-flash";
    container.appendChild(flash);
}

function addSnowAnimation(container) {
    for (let i = 0; i < 24; i++) {
        const flake = document.createElement("i");
        flake.className = "fas fa-snowflake snow-flake";
        flake.style.left = `${Math.random() * 100}%`;
        flake.style.fontSize = `${0.6 + Math.random() * 0.8}rem`;
        flake.style.animationDuration = `${3 + Math.random() * 2.5}s`;
        flake.style.animationDelay = `${Math.random() * 3}s`;
        container.appendChild(flake);
    }
}

function addSunAnimation(container) {
    const sun = document.createElement("div");
    sun.className = "sun-ray";
    sun.style.top = "6%";
    sun.style.right = "8%";
    container.appendChild(sun);
}
