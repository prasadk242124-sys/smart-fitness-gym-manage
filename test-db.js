
const db = require("./config/db");

async function testConnection() {
    console.log("Testing TiDB Cloud connection...");

    try {
        const [rows] = await db.execute("SHOW TABLES");

        console.log("SUCCESS: Database connected!");
        console.log("Tables found:", rows.length);
        console.log("Table names:");

        rows.forEach(row => {
            console.log(Object.values(row)[0]);
        });

    } catch (error) {
        console.error("FAILED: Database connection error!");
        console.error(error.message);
    } finally {
        await db.end();
    }
}

testConnection();
