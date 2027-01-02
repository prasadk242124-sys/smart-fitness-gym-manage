const express = require("express");
const db = require("../config/db");
const requireOwner = require("../middleware/requireOwner");

const router = express.Router();

router.use(requireOwner);

// ======================================
// HELPERS
// ======================================

function validDate(date) {
    if (!date || typeof date !== "string") return false;

    const parsed = new Date(`${date}T00:00:00Z`);

    return (
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === date
    );
}

function formatIndianPhone(phone) {
    let number = String(phone || "").replace(/\D/g, "");

    if (number.length === 10) {
        number = "91" + number;
    }

    if (number.length === 12 && number.startsWith("91")) {
        return number;
    }

    return null;
}

// ======================================
// MSG91 SMS SENDER
// ======================================

async function sendExpirySMS(phone, memberName) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const templateId = process.env.MSG91_TEMPLATE_ID;

    if (!authKey || !templateId) {
        throw new Error("MSG91 credentials are missing.");
    }

    const mobile = formatIndianPhone(phone);

    if (!mobile) {
        throw new Error("Invalid Indian mobile number.");
    }

    const response = await fetch("https://control.msg91.com/api/v5/flow", {
        method: "POST",
        headers: {
            accept: "application/json",
            authkey: authKey,
            "content-type": "application/json"
        },
        body: JSON.stringify({
            template_id: templateId,
            short_url: "0",
            realTimeResponse: "1",
            recipients: [
                {
                    mobiles: mobile,
                    VAR1: memberName
                }
            ]
        })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.type === "error" || result.status === "error") {
        throw new Error(
            result.message || `MSG91 request failed with status ${response.status}`
        );
    }

    return result;
}

// ======================================
// AUTOMATIC THREE-DAY SMS REMINDERS
// ======================================

async function runExpiryReminders() {
    console.log("[SMS] Checking memberships expiring in 3 days...");

    try {
        if (!process.env.MSG91_AUTH_KEY || !process.env.MSG91_TEMPLATE_ID) {
            console.log("[SMS] MSG91 credentials are not configured. SMS skipped.");
            return;
        }

        const [members] = await db.execute(
            `SELECT
                ms.id AS membership_id,
                ms.end_date,
                m.full_name,
                m.phone
             FROM memberships ms
             JOIN members m ON m.id = ms.member_id
             WHERE m.is_active = 1
               AND DATEDIFF(ms.end_date, CURDATE()) = 3`
        );

        for (const member of members) {
            const expiryDate = String(member.end_date).slice(0, 10);
            const phone = String(member.phone || "");

            try {
                const [existing] = await db.execute(
                    `SELECT id, status
                     FROM sms_reminder_logs
                     WHERE membership_id = ?
                       AND expiry_date = ?
                       AND reminder_type = '3_DAY'
                     LIMIT 1`,
                    [member.membership_id, expiryDate]
                );

                if (
                    existing.length &&
                    ["SENT", "PENDING"].includes(existing[0].status)
                ) {
                    continue;
                }

                let logId;

                if (existing.length) {
                    logId = existing[0].id;

                    await db.execute(
                        `UPDATE sms_reminder_logs
                         SET status = 'PENDING',
                             phone = ?,
                             message = ?,
                             sent_at = NULL
                         WHERE id = ?`,
                        [
                            phone,
                            `SMART FITNESS: Dear ${member.full_name}, your gym membership will expire in 3 days. Please renew your membership. Thank you.`,
                            logId
                        ]
                    );
                } else {
                    const [insertResult] = await db.execute(
                        `INSERT INTO sms_reminder_logs
                         (membership_id, expiry_date, reminder_type,
                          phone, message, status)
                         VALUES (?, ?, '3_DAY', ?, ?, 'PENDING')`,
                        [
                            member.membership_id,
                            expiryDate,
                            phone,
                            `SMART FITNESS: Dear ${member.full_name}, your gym membership will expire in 3 days. Please renew your membership. Thank you.`
                        ]
                    );

                    logId = insertResult.insertId;
                }

                const smsResult = await sendExpirySMS(phone, member.full_name);

                const providerMessageId =
                    smsResult.message ||
                    smsResult.request_id ||
                    smsResult.data?.message ||
                    null;

                await db.execute(
                    `UPDATE sms_reminder_logs
                     SET status = 'SENT',
                         provider_message_id = ?,
                         sent_at = NOW()
                     WHERE id = ?`,
                    [providerMessageId, logId]
                );

                console.log(`[SMS] Reminder submitted for ${member.full_name}`);

            } catch (error) {
                console.error(
                    `[SMS] Failed for ${member.full_name}:`,
                    error.message
                );

                try {
                    await db.execute(
                        `UPDATE sms_reminder_logs
                         SET status = 'FAILED'
                         WHERE membership_id = ?
                           AND expiry_date = ?
                           AND reminder_type = '3_DAY'`,
                        [member.membership_id, expiryDate]
                    );
                } catch (logError) {
                    console.error(
                        "[SMS] Could not update failure log:",
                        logError.message
                    );
                }
            }
        }

        console.log("[SMS] Expiry reminder check completed.");

    } catch (error) {
        console.error("[SMS] Reminder scheduler error:", error);
    }
}

// Run when server starts, then every 24 hours.
runExpiryReminders();
setInterval(runExpiryReminders, 24 * 60 * 60 * 1000);

// ======================================
// 1. GET ACTIVE MEMBERSHIP PLANS
// ======================================

router.get("/plans", async (req, res) => {
    try {
        const [plans] = await db.execute(
            `SELECT id, plan_name, duration_days, price, description
             FROM membership_plans
             WHERE is_active = 1
             ORDER BY duration_days ASC`
        );

        res.json({ success: true, plans });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            success: false,
            message: "Unable to load membership plans."
        });
    }
});

// ======================================
// 2. CREATE MEMBERSHIP
// ======================================

router.post("/create", async (req, res) => {
    const {
        member_id,
        plan_id,
        plan_name,
        duration_days,
        start_date,
        total_fee
    } = req.body;

    const memberId = Number(member_id);
    const fee = Number(total_fee);

    if (
        !Number.isInteger(memberId) ||
        memberId < 1 ||
        !validDate(start_date) ||
        !Number.isFinite(fee) ||
        fee < 0
    ) {
        return res.status(400).json({
            success: false,
            message: "Please enter valid membership details."
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [members] = await connection.execute(
            "SELECT id FROM members WHERE id = ? AND is_active = 1",
            [memberId]
        );

        if (!members.length) {
            throw new Error("Member not found.");
        }

        let finalPlanName;
        let finalDuration;
        let finalPlanId = null;

        if (plan_id) {
            const [plans] = await connection.execute(
                `SELECT id, plan_name, duration_days
                 FROM membership_plans
                 WHERE id = ? AND is_active = 1`,
                [Number(plan_id)]
            );

            if (!plans.length) {
                throw new Error("Membership plan not found.");
            }

            finalPlanName = plans[0].plan_name;
            finalDuration = Number(plans[0].duration_days);
            finalPlanId = plans[0].id;

        } else {
            finalPlanName = String(plan_name || "").trim();
            finalDuration = Number(duration_days);

            if (
                !finalPlanName ||
                !Number.isInteger(finalDuration) ||
                finalDuration < 1 ||
                finalDuration > 3650
            ) {
                throw new Error("Enter a valid custom plan and duration.");
            }
        }

        const start = new Date(`${start_date}T00:00:00Z`);
        const end = new Date(start);

        end.setUTCDate(end.getUTCDate() + finalDuration - 1);

        const endDate = end.toISOString().slice(0, 10);

        await connection.execute(
            `INSERT INTO memberships
             (member_id, plan_id, plan_name, start_date,
              end_date, total_fee, status)
             VALUES (?, ?, ?, ?, ?, ?, 'Active')`,
            [
                memberId,
                finalPlanId,
                finalPlanName,
                start_date,
                endDate,
                fee
            ]
        );

        await connection.commit();

        res.status(201).json({
            success: true,
            message: "Membership created successfully!",
            end_date: endDate
        });

    } catch (error) {
        if (connection) await connection.rollback();

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message || "Unable to create membership."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ======================================
// 3. VIEW ALL MEMBERSHIPS
// PHOTO FIELD ADDED HERE
// ======================================

router.get("/all", async (req, res) => {
    try {
        await db.execute(
            `UPDATE memberships
             SET status = CASE
                 WHEN end_date < CURDATE() THEN 'Expired'
                 ELSE 'Active'
             END`
        );

        const [memberships] = await db.execute(
            `SELECT
                ms.id,
                ms.member_id,
                ms.plan_id,
                ms.plan_name,
                ms.start_date,
                ms.end_date,
                ms.total_fee,
                ms.status,

                m.full_name,
                m.phone,
                m.photo,

                COALESCE(SUM(p.amount), 0) AS total_paid,

                GREATEST(
                    ms.total_fee - COALESCE(SUM(p.amount), 0),
                    0
                ) AS remaining_balance,

                DATEDIFF(ms.end_date, CURDATE()) AS days_remaining,

                CASE
                    WHEN ms.end_date < CURDATE() THEN 'Expired'
                    WHEN DATEDIFF(ms.end_date, CURDATE()) <= 3 THEN 'Expiring Soon'
                    ELSE 'Active'
                END AS expiry_status

             FROM memberships ms

             JOIN members m
                ON m.id = ms.member_id

             LEFT JOIN payments p
                ON p.membership_id = ms.id

             WHERE m.is_active = 1

             GROUP BY
                ms.id,
                ms.member_id,
                ms.plan_id,
                ms.plan_name,
                ms.start_date,
                ms.end_date,
                ms.total_fee,
                ms.status,
                m.full_name,
                m.phone,
                m.photo

             ORDER BY ms.end_date ASC`
        );

        res.json({
            success: true,
            memberships
        });

    } catch (error) {
        console.error("Load memberships error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to load memberships."
        });
    }
});

// ======================================
// 4. RECORD PAYMENT
// ======================================

router.post("/:id/payments", async (req, res) => {
    const membershipId = Number(req.params.id);
    const amount = Number(req.body.amount);
    const paymentMethod = String(req.body.payment_method || "").trim();
    const paymentDate = req.body.payment_date;
    const transactionId = String(req.body.transaction_id || "").trim();

    if (
        !Number.isInteger(membershipId) ||
        membershipId < 1 ||
        !Number.isFinite(amount) ||
        amount <= 0 ||
        !validDate(paymentDate) ||
        !["Cash", "PhonePe"].includes(paymentMethod)
    ) {
        return res.status(400).json({
            success: false,
            message: "Please enter valid payment details."
        });
    }

    if (paymentMethod === "PhonePe" && !transactionId) {
        return res.status(400).json({
            success: false,
            message: "Please enter PhonePe transaction ID."
        });
    }

    if (paymentMethod === "Cash" && transactionId) {
        return res.status(400).json({
            success: false,
            message: "Transaction ID is only required for PhonePe."
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const [memberships] = await connection.execute(
            `SELECT
                total_fee,
                (
                    SELECT COALESCE(SUM(amount), 0)
                    FROM payments
                    WHERE membership_id = memberships.id
                ) AS total_paid
             FROM memberships
             WHERE id = ?
             FOR UPDATE`,
            [membershipId]
        );

        if (!memberships.length) {
            throw new Error("Membership not found.");
        }

        const totalFee = Number(memberships[0].total_fee);
        const totalPaid = Number(memberships[0].total_paid);
        const remaining = totalFee - totalPaid;

        if (remaining <= 0) {
            throw new Error("This membership is already fully paid.");
        }

        if (amount > remaining) {
            throw new Error(
                `Payment exceeds remaining balance of ₹${remaining.toFixed(2)}.`
            );
        }

        const notes = paymentMethod === "PhonePe"
            ? `PhonePe Transaction ID: ${transactionId}`
            : "Cash payment recorded by gym owner";

        await connection.execute(
            `INSERT INTO payments
             (membership_id, amount, payment_method, payment_date, notes)
             VALUES (?, ?, ?, ?, ?)`,
            [
                membershipId,
                amount,
                paymentMethod,
                paymentDate,
                notes
            ]
        );

        await connection.commit();

        res.status(201).json({
            success: true,
            message: "Payment recorded successfully!",
            total_paid: totalPaid + amount,
            remaining_balance: totalFee - totalPaid - amount
        });

    } catch (error) {
        if (connection) await connection.rollback();

        console.error(error);

        res.status(400).json({
            success: false,
            message: error.message || "Unable to record payment."
        });

    } finally {
        if (connection) connection.release();
    }
});

// ======================================
// 5. VIEW PAYMENT HISTORY
// ======================================

router.get("/:id/payments", async (req, res) => {
    const membershipId = Number(req.params.id);

    if (!Number.isInteger(membershipId) || membershipId < 1) {
        return res.status(400).json({
            success: false,
            message: "Invalid membership ID."
        });
    }

    try {
        const [payments] = await db.execute(
            `SELECT
                id,
                membership_id,
                amount,
                payment_method,
                payment_date,
                notes
             FROM payments
             WHERE membership_id = ?
             ORDER BY payment_date DESC, id DESC`,
            [membershipId]
        );

        res.json({ success: true, payments });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            success: false,
            message: "Unable to load payment history."
        });
    }
});

module.exports = router;
