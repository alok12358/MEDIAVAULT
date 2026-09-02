# ⬇️ MediaVault — All-in-One Social Media Downloader

> **MediaVault** is a fast, responsive, and modern media utility web application to download and preview content across 6 major platforms: **Instagram, YouTube, Facebook, TikTok, Twitter/X, and Pinterest**.

![MediaVault Banner](https://img.shields.io/badge/Status-Live-success?style=for-the-badge)
![Node.js](https://img.shields.io/badge/Node.js-v18%2B-green?style=for-the-badge&logo=node.js)
![Express](https://img.shields.io/badge/Express.js-5.x-black?style=for-the-badge&logo=express)
![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)

---

## ✨ Supported Platforms & Features

| Platform | Features |
| :--- | :--- |
| **📸 Instagram** | Profile Viewer, Reels Downloader, Stories Viewer, Highlights Extractor, Post Media Saver |
| **▶️ YouTube** | Video in HD/4K, Audio Extractor (MP3), Thumbnail Grabber, Live Player Preview |
| **📘 Facebook** | HD/SD Video Downloader, Facebook Reels & Stories |
| **🎵 TikTok** | No Watermark Video Downloader, MP3 Audio Extractor |
| **🐦 Twitter / X** | HD Tweet Video Downloader, Animated GIF Saver |
| **📌 Pinterest** | HD Pin Video & High-Resolution Image Downloader |

---

## 🚀 Key Features

* **⚡ 100% Free & No Watermark** — Clean high-definition video downloads without intrusive branding.
* **🌙 Dark / Light Mode** — Premium aesthetic theme switcher with CSS variables and glassmorphism.
* **📱 Fully Responsive & PWA Ready** — Mobile-first UI with installable app capability (manifest.json).
* **🔒 Privacy & Anonymous Browsing** — Download public media without requiring user login.
* **🛡️ Security & Performance** — Helmet security headers, compression, rate-limiting, and smart in-memory caching.

---

## 🛠️ Tech Stack

* **Backend:** Node.js, Express 5, Axios, Helmet, Compression, Node-Cache, JWT, Distube ytdl-core
* **Frontend:** HTML5, Modern Vanilla CSS3 (Design Tokens, Glassmorphism, Micro-animations), JavaScript (ES6+)

---

## ⚙️ Quick Start Guide

### 1. Clone the repository
\\\ash
git clone https://github.com/alok12358/MEDIAVAULT.git
cd MEDIAVAULT
\\\

### 2. Install dependencies
\\\ash
npm install
cd backend && npm install
\\\

### 3. Setup Environment Variables
Create a \.env\ file in the root directory (refer to \.env.example\):
\\\env
PORT=5000
NODE_ENV=development
RAPIDAPI_KEY=your_rapidapi_key_here
RAPIDAPI_HOST=instagram-scraper-stable-api.p.rapidapi.com
JWT_SECRET=your_jwt_secret_key_here
CACHE_TTL=300
FRONTEND_URL=http://localhost:5000
\\\

### 4. Start the Application
\\\ash
# From root directory
npm start
\\\
Visit **\http://localhost:5000\** in your browser!

---

## 📄 License
This project is for educational and personal use only. All trademarks and logos belong to their respective owners.
