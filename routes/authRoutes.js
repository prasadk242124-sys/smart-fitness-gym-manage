
const express = require("express");
const bcrypt = require("bcrypt");
const db = require("../config/db");

const router = express.Router();

// OWNER LOGIN
router.post("/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({
                success: false,
                message: "Enter username and password"
            });
        }

        const [owners] = await db.execute(
            "SELECT id, username, password FROM owners WHERE username = ?",
            [username]
        );

        if (owners.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password"
            });
        }

        const owner = owners[0];
        const isMatch = await bcrypt.compare(password, owner.password);

        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password"
            });
        }

        req.session.regenerate((err) => {
            if (err) {
                return res.status(500).json({
                    success: false,
                    message: "Login failed"
                });
            }

            req.session.ownerId = owner.id;

            res.json({
                success: true,
                message: "Owner login successful"
            });
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({
            success: false,
            message: "Server error"
        });
    }
});

// CHECK LOGIN
router.get("/check", (req, res) => {
    res.json({
        loggedIn: !!(req.session && req.session.ownerId)
    });
});

// OWNER LOGOUT
router.post("/logout", (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: "Logout failed"
            });
        }

        res.clearCookie("gym.sid");

        res.json({
            success: true,
            message: "Logged out successfully"
        });
    });
});

module.exports = router;

