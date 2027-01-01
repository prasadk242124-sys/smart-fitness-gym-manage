require("dotenv").config();

const bcrypt = require("bcryptjs");
const db = require("../config/db");

async function createOwner() {
    try {
        const username = process.env.OWNER_USERNAME;
        const password = process.env.OWNER_PASSWORD;

        if (!username || !password) {
            throw new Error("Owner credentials missing in .env");
        }

        const [existing] = await db.execute(
            "SELECT id FROM owners WHERE username = ?",
            [username]
        );

        if (existing.length > 0) {
            console.log("Owner account already exists.");
            return;
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        await db.execute(
            "INSERT INTO owners (username, password) VALUES (?, ?)",
            [username, hashedPassword]
        );

        console.log("Gym owner account created successfully!");

    } catch (error) {
        console.error("Error:", error.message);
    } finally {
        await db.end();
    }
}

createOwner();
