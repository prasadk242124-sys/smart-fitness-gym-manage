
require("dotenv").config();

const db = require("./config/db");

async function testConnection() {
    try {
        const connection = await db.getConnection();

        console.log("MySQL Connected Successfully!");

        connection.release();
        process.exit(0);

    } catch (error) {
        console.log("Database Connection Failed:", error.message);
        process.exit(1);
    }
}

testConnection();
