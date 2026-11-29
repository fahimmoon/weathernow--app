# WeatherNow — Real-Time Weather Dashboard, Air Quality & Interactive Radar Map 🌤️🌍

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Available-10b981?style=for-the-badge&logo=github)](https://fahimmoon.github.io/weathernow--app/)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)](#)
[![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)](#)
[![JavaScript ES6+](https://img.shields.io/badge/JavaScript-ES6%2B-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](#)
[![Leaflet.js](https://img.shields.io/badge/Leaflet.js-199900?style=for-the-badge&logo=leaflet&logoColor=white)](#)

**WeatherNow** is a modern, responsive meteorological dashboard and interactive GIS weather radar map application. It delivers real-time atmospheric telemetry, 24-hour temperature & precipitation curves, 5-day outlooks, live Air Quality Index (AQI) pollutant breakdowns, and multi-layer global weather radar maps.

---

## 🚀 Live Demo

👉 [**Explore WeatherNow Live**](https://fahimmoon.github.io/weathernow--app/)

---

## 📸 Screenshots & Interface Preview

### 🖥️ Desktop Experience (Weather Dashboard & Live Radar Map)

| **Main Weather & Air Quality Dashboard** | **Interactive Weather Radar & Point Telemetry Map** |
| :---: | :---: |
| ![Desktop Weather Dashboard](assets/screenshots/dashboard-desktop.jpg) | ![Desktop Weather Radar Map](assets/screenshots/radar-map-desktop.jpg) |

---

### 📱 Mobile Responsive Experience (Light & Dark Themes)

| **Mobile Light Theme** | **Mobile Dark Theme** |
| :---: | :---: |
| <img src="assets/screenshots/mobile-light.png" alt="Mobile Light Mode" width="320"> | <img src="assets/screenshots/mobile-dark.png" alt="Mobile Dark Mode" width="320"> |

---

## ✨ Key Features & Meteorological Logic

### 1. 🌍 Universal Multi-Source Location & GPS Search
- **Dual-Geocoding Engine**: Resolves any city, town, village, valley, or landmark worldwide by querying the **OpenWeatherMap Direct Geocoding API** and **OpenStreetMap Nominatim API** in parallel.
- **Direct GPS Coordinate Support**: Search directly by raw latitude/longitude coordinates (e.g., `35.56, 74.67`), complete with automatic reverse-geocoding.
- **Live Autocomplete Dropdown**: Interactive suggestion list showing city, state/province, country code, and coordinates with full keyboard (`ArrowUp` / `ArrowDown` / `Enter`) and touch support.
- **One-Click Browser Geolocation**: Instant GPS location detection with persistent recent search history chips.

### 2. 🌡️ Real-Time Atmospheric Physics & Telemetry
- **Daylight Progress & Solar Cycle Math**: Computes exact daylight duration (`Xh Ym`), solar cycle progress percentage (`0% – 100%`), and countdown until sunrise or sunset using the target city's UTC timezone offset.
- **Magnus-Tetens Dew Point Calculation**: Computes real-time Dew Point temperature from ambient temperature and relative humidity.
- **Thermodynamic Context & Wind Compass**: Explains *Feels Like* differences (Wind Chill vs. Humidity Heat Index), classifies barometric pressure systems (*Low Pressure*, *Standard*, *High Pressure Ridge*), and rotates a live wind compass needle to the exact meteorological wind degree (`0° – 360°`) alongside wind gust speeds.
- **Smart Weather Advisory Engine**: Generates context-aware recommendations based on active storms, upcoming 12-hour rain probability, wind speed, freezing temperatures, heat index, and air quality.

### 3. 🫁 Ultra-Fast Air Quality Index (AQI) & Pollutant Breakdown
- **Dual-CDN Parallel Racing (`Promise.any`)**: Queries **OpenWeatherMap Air Pollution API** and **Open-Meteo Air Quality Edge CDN** concurrently for sub-200ms response times anywhere on Earth.
- **4-Pollutant Telemetry**: Displays color-coded AQI levels (`1 • Good` through `5 • Very Poor`), an interactive spectrum slider, health guidance, and live concentrations of **$\text{PM}_{2.5}$**, **$\text{PM}_{10}$**, **$\text{O}_3$ (Ozone)**, and **$\text{NO}_2$** in $\mu\text{g/m}^3$.

### 4. 📈 24-Hour SVG Trend Curve & 5-Day Forecast Range Bars
- **Smooth SVG Temperature Curve**: Dynamically renders a responsive 24-hour SVG temperature curve with gradient area fill above 3-hour interval cards showing precipitation probability (`%`).
- **5-Day Range Bars**: Aggregates 3-hour forecast intervals by the target city's local date to compute true daily highs and lows, rendered with visual temperature range bars scaled across the 5-day window.

### 5. 🗺️ Interactive Weather Radar & GIS Map (`map.html`)
- **6 Radar Overlay Modes**: Switch seamlessly between **Temperature**, **Precipitation**, **Cloud Cover**, **Wind Speed**, **Sea Level Pressure**, and **Clean Map** over a zero-watermark OpenStreetMap base layer.
- **Adjustable Radar Intensity & Dynamic Scale Legend**: Fine-tune overlay opacity (`20% – 100%`) and view a live color-scale legend that automatically adapts to `°C` / `°F` and `km/h` / `mph`.
- **Live City Weather Pills & Click-Anywhere Telemetry**: View floating live weather badges for global/regional hubs and click any point on Earth to inspect its current weather, AQI, $\text{PM}_{2.5}$, Dew Point, and upcoming **12-Hour Mini Trend** with 0ms in-memory caching.

---

## 🏗️ Tech Stack & Architecture

- **Frontend Markup**: Semantic HTML5 with ARIA live regions, accessible dialogs, and SVG data visualizations.
- **Styling & Responsive Design**: Modern CSS3 with Custom Properties, Glassmorphism (`backdrop-filter`), fluid `clamp()` typography, adaptive Day/Night weather themes, and multi-breakpoint CSS Grid/Flexbox layouts (`320px` mobile up to `1440px+` ultra-wide).
- **Application Logic**: Vanilla JavaScript (ES6+) utilizing `Promise.all` / `Promise.any` concurrency, `AbortController` request timeouts, 5-minute in-memory telemetry caching, and `localStorage` state synchronization across pages.
- **Mapping & Data APIs**:
  - **Leaflet.js & OpenStreetMap** (Interactive GIS map & custom divIcon markers)
  - **OpenWeatherMap API** (Current Weather, 5-Day / 3-Hour Forecast, Geocoding, Air Pollution & Weather Map Tiles)
  - **Open-Meteo Air Quality API** & **OpenStreetMap Nominatim Geocoding**

---

## 📂 Project Structure

```text
weathernow--app/
├── assets/
│   └── screenshots/
│       ├── dashboard-desktop.jpg
│       ├── radar-map-desktop.jpg
│       ├── mobile-light.png
│       └── mobile-dark.png
├── css/
│   ├── style.css          # Core design system, responsive grid, animations & dark mode
│   └── map.css            # Radar map layout, HUD controls, legends & custom map pins
├── js/
│   ├── script.js          # Home dashboard, geocoding engine, AQI, SVG chart & forecast logic
│   └── map.js             # Leaflet radar layers, progressive city pills & point telemetry
├── index.html             # Main Weather & Air Quality Dashboard
├── map.html               # Interactive Weather Radar & Telemetry Map
└── README.md              # Project documentation
```

---

## 🔧 Getting Started Locally

No build tools or package installations are required:

1. **Clone the repository**:
   ```bash
   git clone https://github.com/fahimmoon/weathernow--app.git
   cd weathernow--app
   ```

2. **Launch the application**:
   - Open `index.html` directly in your web browser, or
   - Use any static local server (e.g., VS Code **Live Server** or `npx serve .`).

---

## 📬 Author & Contact

- **Fahim Ahmad**
- 📧 **Email**: [moonhunzai83@gmail.com](mailto:moonhunzai83@gmail.com)
- 🔗 **LinkedIn**: [Fahim Ahmad](https://www.linkedin.com/in/fahim-ahmad-589a81246/)
- 🌐 **Portfolio**: [fahimmoon.github.io](https://fahimmoon.github.io/portfolio-website-main/)
- 💻 **GitHub**: [@fahimmoon](https://github.com/fahimmoon)

---

## 📝 License

This project is open source and available under the **MIT License**.
