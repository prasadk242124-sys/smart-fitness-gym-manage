
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const path = require("path");
const fs = require("fs");

const requireOwner = require("./middleware/requireOwner");

const authRoutes = require("./routes/authRoutes");
const memberRoutes = require("./routes/memberRoutes");
const membershipRoutes = require("./routes/membershipRoutes");

const db = require("./config/db");

const app = express();
const PORT = process.env.PORT || 3000;
app.set("trust proxy", 1);

// =====================================
// ENVIRONMENT CHECK
// =====================================

if (!process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET is missing in Render environment variables.");
}

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
    throw new Error("Database environment variables are missing.");
}

// =====================================
// RENDER PROXY SETTINGS
// =====================================

if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
}

// =====================================
// CREATE UPLOADS FOLDER
// =====================================

const uploadFolder = path.join(__dirname, "uploads");

if (!fs.existsSync(uploadFolder)) {
    fs.mkdirSync(uploadFolder, { recursive: true });
}

// =====================================
// BODY PARSING
// =====================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// =====================================
// SESSION CONFIGURATION
// =====================================

app.use(
    session({
        name: "gym.sid",
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,

        cookie: {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            maxAge: 24 * 60 * 60 * 1000
        }
    })
);

// =====================================
// STATIC FILES
// =====================================

app.use(express.static(path.join(__dirname, "public")));

app.use("/uploads", express.static(uploadFolder));

// =====================================
// API ROUTES
// =====================================

app.use("/api/auth", authRoutes);
app.use("/api/members", memberRoutes);
app.use("/api/memberships", membershipRoutes);

// =====================================
// PUBLIC PAGES
// =====================================

app.get("/", (req, res) => {
    res.redirect("/login");
});

app.get("/login", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "login.html"));
});

// =====================================
// PROTECTED PAGES
// =====================================

app.get("/dashboard", requireOwner, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/gym-management", requireOwner, (req, res) => {
    res.sendFile(path.join(__dirname, "public", "gym-management.html"));
});

// =====================================
// PROTECT HTML FILE DIRECT ACCESS
// =====================================

const protectedPages = [
    "dashboard.html",
    "gym-management.html",
    "members.html",
    "memberships.html"
];

app.get("/:page", (req, res, next) => {
    const page = req.params.page;

    if (!protectedPages.includes(page)) {
        return next();
    }

    if (!req.session || !req.session.ownerId) {
        return res.redirect("/login");
    }

    const filePath = path.join(__dirname, "public", page);

    if (!fs.existsSync(filePath)) {
        return res.status(404).send("Page not found.");
    }

    res.sendFile(filePath);
});

// =====================================
// 404 HANDLER
// =====================================

app.use((req, res) => {
    if (req.originalUrl.startsWith("/api/")) {
        return res.status(404).json({
            success: false,
            message: "API route not found."
        });
    }

    res.status(404).send("Page not found.");
});

// =====================================
// ERROR HANDLER
// =====================================

app.use((err, req, res, next) => {
    console.error("Server error:", err);

    if (res.headersSent) {
        return next(err);
    }

    res.status(500).json({
        success: false,
        message: "Internal server error."
    });
});

// =====================================
// DATABASE CONNECTION + START SERVER
// =====================================

async function startServer() {
    try {
        const connection = await db.getConnection();

        console.log("Database connected successfully!");

        connection.release();

        app.listen(PORT, () => {
            console.log(`SMART FITNESS server running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Database connection failed:", error);
        process.exit(1);
    }
}

startServer();
