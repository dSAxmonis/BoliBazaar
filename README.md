# BoliBazaar 🔨

BoliBazaar is a premium, high-performance real-time online auction platform designed for secure, transparent, and fair bidding. Built with **React**, **Node.js/Express**, and **MySQL (via Prisma ORM)** alongside real-time WebSocket communication, it features robust transactional controls, anti-spam rate limiting, and dynamic user watchlists.

## 🚀 Key Features

* **Real-Time Bidding**: Powered by **Socket.io** to synchronize new bids, outbid alerts, and seller notifications instantaneously across all connected clients without page reloads.
* **Fairness in Bidding & Transactional Integrity**:
  * **Atomic Database Transactions**: Utilizes Prisma transactions (`prisma.$transaction`) to guarantee that bid placements and auction price updates are committed atomically, preventing inconsistent states during concurrent bidding.
  * **Referential Integrity & Cascading Rules**: Foreign keys and database-level cascades (`ON DELETE CASCADE`, `ON DELETE SET NULL`) guarantee referential integrity across users, products, bids, watchlist, and notifications.
  * **Anti-Bot Rate Limiting**: Endpoint protection via Redis-backed rate limiters (with in-memory fail-open fallbacks) applied to bid submissions, signups, and logins.
* **Google OAuth & Two-Step Verification**:
  * **Social Login**: Integrated direct Google OAuth 2.0 using Passport.js with automatic backend profile creation and account linking.
  * **Password Creation Redirect Flow**: If a user signed up via Google and has no password set, attempting a manual login sends a verification OTP to their email and redirects them to a password creation screen, allowing dual login methods (Google + Password).
  * **Email Auth**: Secure registration verification links and login OTP codes managed dynamically with Redis caching.
* **Zero-SMTP & Redis Fail-Open Resilience**:
  * **Nodemailer Fallback**: Gracefully catches SMTP connection timeouts (often caused by cloud mail port blocks on free tiers) and displays mock OTPs / activation links directly in client toasts for verification.
  * **Cache Fallback**: Automatically routes Redis commands to a local Map cache if the Redis client is disconnected or unconfigured.
* **Dynamic Watchlist & Profile Dashboard**:
  * Dedicated **Watchlist** tab enabling users to track live auctions, receive status updates, and manage watched listings.
  * Clickable **Active Auctions** and **Watchlist** overview cards linking straight to dashboard feeds.
  * Dynamic cleanup hides orphan listings from feeds and stats if a seller's user account is deleted.
* **Seller Controls**: Sellers are restricted from bidding on their own listings. Modifications or deletions of listed auctions are locked once active bids are received (`bids.length > 0`).
* **Automated Expiry Scheduler**: Backend cron workers monitor auction end-times, automatically transitioning completed listings to `"Sold"` or `"Expired"`, declaring winning bidders, and delivering real-time and inbox notifications.

---

## 🛠️ Tech Stack

* **Frontend**: React.js, Redux Toolkit, React Router, TailwindCSS, Framer Motion, React Hook Form, Lucide / React Icons.
* **Backend**: Node.js, Express.js, MySQL (Prisma ORM), Redis (Upstash client), Socket.io, Nodemailer, Cloudinary (Image hosting).
* **Security & Validation**: Zod validation schemas, Bcrypt hashing, JSON Web Tokens (JWT), Redis Rate Limiting.

---

## 📂 Project Structure

```text
├── client/                 # React Frontend Client
│   ├── src/
│   │   ├── components/     # UI Components (Dashboard, Profile, Navbar, Common)
│   │   ├── pages/          # Pages (Home, Auctions, Details, Auth Pages)
│   │   ├── services/       # API Connectors, Routes, Operations
│   │   └── slices/         # Redux state management (Auth, Profile, Cart)
│   ├── .env.example        # Client environment template
│   └── package.json
│
├── server/                 # Express Backend API Server
│   ├── config/             # Database (Prisma), Redis, Passport, Zod Schemas
│   ├── controllers/        # Controllers (Auth, Bids, Auctions, Users, Category, Notification)
│   ├── middlewares/        # Authentication and Rate Limiter Middlewares
│   ├── prisma/             # Prisma Schema and Migrations
│   │   ├── migrations/     # Version-controlled SQL migrations
│   │   └── schema.prisma   # Declarative database models
│   ├── routes/             # API Route Handlers
│   ├── socket/             # Socket.io Server Setup
│   ├── utils/              # Schedulers, Cloudinary, Email services
│   ├── .env.example        # Server environment template
│   └── index.js            # Main Server Entrypoint
│
└── scripts/                # Development and test utility scripts
```

---

## ⚙️ Environment Configurations

### Backend (`server/.env`)
Copy `server/.env.example` to `server/.env` and update values:
```env
# Database (MySQL via Prisma)
DATABASE_URL="mysql://root:password@localhost:3306/bolibazaar"

# Server Configuration
PORT="8001"
NODE_ENV="development"
FRONTEND_URL="http://localhost:5173"

# Authentication & Security
JWT_SECRET="your_jwt_secret"

# Redis Server
REDIS_URL="rediss://default:token@host:6379"

# Cloudinary Media Storage
CLOUDINARY_CLOUD_NAME="your_cloud_name"
CLOUDINARY_API_KEY="your_api_key"
CLOUDINARY_API_SECRET="your_api_secret"
FOLDER_NAME="BoliBazaar"

# Email SMTP Setup (Nodemailer)
MAIL_USER="your_email@gmail.com"
MAIL_PASSWORD="your_app_password"

# Google Passport OAuth Credentials
GOOGLE_CLIENT_ID="your_google_client_id"
GOOGLE_CLIENT_SECRET="your_google_client_secret"
```

### Frontend (`client/.env`)
Copy `client/.env.example` to `client/.env`:
```env
VITE_BASE_URL="http://localhost:8001/api/v1"
VITE_SOCKET_URL="http://localhost:8001"
```

---

## 🗄️ Database Management with Prisma

Inside `server/`:
* **Run migrations**: `npx prisma migrate dev`
* **Open Prisma Studio (Visual DB GUI)**: `npm run studio` or `npx prisma studio`
* **Seed default categories**: `npm run seed`

---

## 📦 Deployment Reminders

1. **Google Console Credentials**: 
   Ensure your frontend URL (e.g. `https://your-app.vercel.app`) is added under **Authorized JavaScript Origins** and your backend callback URL (e.g. `https://your-api.com/api/v1/auth/google/callback`) is added under **Authorized Redirect URIs** in your Google Cloud Console.
2. **CORS Origin Configuration**:
   Production domains must be added to the whitelist arrays in [server/index.js](server/index.js) and [server/socket/socket.js](server/socket/socket.js).
