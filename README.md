# ShopSphere – Full-Stack E-Commerce Platform

ShopSphere is a full-stack e-commerce web application that provides a seamless shopping experience, from product discovery to checkout and order management. It combines a responsive frontend, RESTful backend APIs and a MySQL database.

## Key Features

- Product catalogue with 200 products across 10 categories
- Product search and filtering
- User registration and login
- Shopping cart and wishlist with database persistence
- Guest cart merging after login
- Multiple delivery addresses with validation
- Checkout with server-side price calculations
- Cash on Delivery (COD)
- Order confirmation, history, tracking status and cancellation
- Automatic inventory deduction and stock restoration
- Responsive interface and dark mode
- Razorpay test-mode integration code (activation and external testing deferred)

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express.js |
| Database | MySQL |
| API | REST APIs |
| Security | JWT authentication, CSRF protection, server-side validation |
| Payment | Cash on Delivery; Razorpay SDK (deferred activation) |
| Version control | Git, GitHub |

## System Architecture

```mermaid
flowchart TD
    U[Customer] --> F[HTML / CSS / JavaScript]
    F --> A[Node.js / Express REST API]
    A --> M[Authentication and validation]
    M --> C[Business logic and controllers]
    C --> D[(MySQL Database)]
    C -. Optional test-mode integration .-> R[Razorpay]
```

## Project Structure

```text
ShopSphere-E-Commerce-Website/
├── database/
│   └── schema.sql
├── public/
│   ├── css/
│   └── js/
├── src/
│   ├── config/
│   ├── controllers/
│   ├── routes/
│   ├── scripts/
│   ├── utils/
│   └── app.js
├── index.html
├── login.html
├── checkout.html
├── order-confirmation.html
├── orders.html
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
└── README.md
```

## Getting Started

### Prerequisites

- Node.js and npm
- MySQL Server
- Git

### Installation

Clone the repository:

```bash
git clone -b fullstack-development https://github.com/Samruddhipise/ShopSphere-E-Commerce-Website.git
cd ShopSphere-E-Commerce-Website
npm ci
```

Create a local `.env` file from `.env.example`. In Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Configure your local MySQL connection and authentication settings using the variable names in `.env.example`. Use a strong JWT secret. Never commit `.env` or real credentials.

Create the MySQL database matching your environment configuration and import `database/schema.sql` using MySQL Workbench or the MySQL command-line client. Inspect the available project scripts using `npm run` for catalogue seeding and database migration commands. Apply the appropriate migrations if upgrading an existing database; do not reset an existing database.

Start the application:

```bash
npm start
```

Open [http://localhost:5000](http://localhost:5000) in your browser.

Razorpay credentials are not required for Cash on Delivery. Online payment activation and external gateway testing are deferred.

## Database Design

The application manages relational data for users, categories, products, cart items, wishlist items, delivery addresses, orders, order items and payments. Order processing uses database transactions to maintain inventory and order consistency.

## Selected REST API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Application health check |
| GET | `/api/addresses` | List saved addresses |
| POST | `/api/addresses` | Create delivery address |
| PUT | `/api/addresses/:id` | Update delivery address |
| PATCH | `/api/addresses/:id/default` | Set default address |
| DELETE | `/api/addresses/:id` | Delete address |
| GET | `/api/orders/checkout-summary` | Calculate checkout totals |
| GET | `/api/orders` | Retrieve order history |
| POST | `/api/orders` | Place order |
| GET | `/api/orders/:id` | Retrieve order details |
| POST | `/api/orders/:id/cancel` | Cancel eligible order |

Protected routes require authentication; applicable state-changing routes enforce CSRF protection.

## Security and Data Integrity

- JWT-based authentication and CSRF protection
- Server-side input validation and price calculation
- User-specific access controls for addresses and orders
- Transactional order processing with rollback on failure
- Idempotency checks to prevent duplicate order processing
- Stock validation and protection against duplicate stock restoration
- Environment-based credential configuration
- Razorpay signature verification code and test-mode safeguards

## Testing

The development verification reports recorded the following results:

| Test suite | Reported result |
| --- | --- |
| Cart and wishlist API tests | 9/9 passed |
| Checkout and order API tests | 8/8 passed |
| Razorpay integration tests using a simulated SDK | 7/7 passed |
| JavaScript syntax checks | Passed |
| Database verification | Passed |
| Browser checkout and COD workflow | Passed |

Run the available database verification command:

```bash
npm run db:verify
```

External Razorpay transactions and webhook delivery have not been verified with actual gateway credentials. The results above describe development verification, not a production security certification.

## Development Roadmap

- [x] Frontend and backend integration
- [x] Product catalogue, cart and wishlist
- [x] Checkout, delivery addresses and order management
- [x] Cash on Delivery
- [ ] Complete remaining product images
- [ ] Razorpay activation and external gateway testing (optional)
- [ ] Admin dashboard
- [ ] Docker containerization
- [ ] GitHub Actions CI/CD
- [ ] AWS cloud deployment
- [ ] Final security and performance testing

## Developer

**Samruddhi Pise**

B.Tech Computer Science and Engineering Student

GitHub: [Samruddhipise](https://github.com/Samruddhipise)
