# La Primorà — Backend API

Modular Node.js + Express (ES Modules) backend foundation for the **La Primorà** e-commerce platform.

> **Current Phase Notice:** This initialization sets up the Express server, security middlewares, validation schemas, utilities, and all modular route declarations. **Database creation, Prisma schema generation, migrations, seeding, and business-logic persistence are intentionally deferred to the next phase.**

## Tech Stack

- **Runtime:** Node.js (`>=18`) with ES Modules (`"type": "module"`)
- **Framework:** Express.js
- **Planned Database / ORM (Phase 2):** MySQL (via XAMPP) + Prisma ORM (`@prisma/client`, `prisma`)
- **Security & Middleware:** `helmet`, `cors`, `express-rate-limit`, `cookie-parser`, `morgan`, `jsonwebtoken`, `bcryptjs`, `zod`, `multer`
- **Testing:** `vitest`, `supertest`

## Project Structure

```text
backend/
├── src/
│   ├── config/        # env, cors, database placeholder, payment, storage configs
│   ├── controllers/   # HTTP request handlers (currently health.controller.js)
│   ├── middlewares/   # auth, role, validate, rateLimit, upload, notFound, error
│   ├── routes/        # /api/health and modular route scaffolds wired to 501 placeholder
│   ├── utils/         # ApiError, ApiResponse, asyncHandler, jwt, password, pagination, constants
│   ├── validators/    # Zod schemas for auth, users, products, categories, orders, customers, coupons, settings
│   ├── app.js         # Express application setup
│   └── server.js      # HTTP server & graceful shutdown
├── tests/
│   ├── unit/          # Utility unit tests
│   └── integration/   # Supertest Express integration tests
├── uploads/           # Local upload staging directory (.gitkeep)
├── .env.example       # Environment variable template (XAMPP MySQL URL included)
└── package.json
```

## Setup & Scripts

1. Copy `.env.example` to `.env` when customizing local values:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run development server:
   ```bash
   npm run dev
   ```
4. Run production start:
   ```bash
   npm start
   ```
5. Run automated tests:
   ```bash
   npm test
   ```

## Available Endpoint

- `GET /api/health` — Returns HTTP `200` with server status, environment, uptime, timestamp, and deferred database status.
- All planned module routes under `/api/*` (`auth`, `users`, `products`, `categories`, `brands`, `collections`, `orders`, `customers`, `cart`, `wishlist`, `payments`, `returns`, `coupons`, `campaigns`, `flash-sales`, `affiliates`, `reviews`, `analytics`, `reports`, `settings`, `admin`, `notifications`, `support`, `uploads`) return HTTP `501 NOT_IMPLEMENTED` until database integration is completed.

## Future Database Setup (XAMPP MySQL + Prisma — Not Active Yet)

When moving to the database phase:
1. Start **Apache** and **MySQL** in XAMPP Control Panel.
2. Create the `la_primora` MySQL database (for example via phpMyAdmin).
3. Configure `DATABASE_URL` in `backend/.env` (`mysql://root:@localhost:3306/la_primora`).
4. Define `prisma/schema.prisma`, run `npx prisma migrate dev`, and replace the `notImplemented` route handlers with database-backed controllers and services.
