
const express = require("express");
const multer = require("multer");
const { v2: cloudinary } = require("cloudinary");
const { CloudinaryStorage } = require("multer-storage-cloudinary");

const db = require("../config/db");
const requireOwner = require("../middleware/requireOwner");

const router = express.Router();

// ======================================
// CLOUDINARY CONFIGURATION
// ======================================

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

const storage = new CloudinaryStorage({
    cloudinary,
    params: async (req, file) => ({
        folder: "smart-fitness/members",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
        public_id:
            Date.now() + "-" + Math.round(Math.random() * 1000000)
    })
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Upload JPG, PNG or WEBP images only."));
        }
    }
});

// Delete uploaded Cloudinary photo if database operation fails
async function removeUploadedFile(file) {
    if (!file || !file.filename) return;

    try {
        await cloudinary.uploader.destroy(file.filename, {
            resource_type: "image"
        });
    } catch (error) {
        console.error("Cloudinary cleanup error:", error);
    }
}

// ======================================
// 1. COMPLETE REGISTRATION
// MEMBER + MEMBERSHIP + OPTIONAL PAYMENT
// ======================================

router.post(
    "/register-complete",
    requireOwner,
    upload.single("photo"),
    async (req, res) => {
        let connection;

        try {
            const {
                full_name,
                phone,
                email,
                gender,
                join_date,
                plan_id,
                plan_name,
                duration_days,
                start_date,
                total_fee,
                first_payment,
                payment_method,
                payment_date,
                transaction_id
            } = req.body;

            const name = String(full_name || "").trim();
            const mobile = String(phone || "").trim();
            const fee = Number(total_fee);

            const payment =
                first_payment === "" ||
                first_payment === undefined ||
                first_payment === null
                    ? 0
                    : Number(first_payment);

            const method = String(payment_method || "").trim();
            const transaction = String(transaction_id || "").trim();

            if (!name || !mobile || !join_date || !req.file) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "Name, phone, joining date and photo are required."
                });
            }

            if (
                !start_date ||
                !Number.isFinite(fee) ||
                fee < 0 ||
                !Number.isFinite(payment) ||
                payment < 0
            ) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "Enter valid membership and payment details."
                });
            }

            if (payment > fee) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "First payment cannot exceed membership fee."
                });
            }

            if (payment > 0) {
                if (!["Cash", "PhonePe"].includes(method)) {
                    await removeUploadedFile(req.file);

                    return res.status(400).json({
                        success: false,
                        message: "Select Cash or PhonePe."
                    });
                }

                if (method === "PhonePe" && !transaction) {
                    await removeUploadedFile(req.file);

                    return res.status(400).json({
                        success: false,
                        message: "Enter PhonePe transaction ID."
                    });
                }

                if (method === "Cash" && transaction) {
                    await removeUploadedFile(req.file);

                    return res.status(400).json({
                        success: false,
                        message: "Transaction ID is only needed for PhonePe."
                    });
                }

                if (!payment_date) {
                    await removeUploadedFile(req.file);

                    return res.status(400).json({
                        success: false,
                        message: "Enter payment date."
                    });
                }
            }

            connection = await db.getConnection();
            await connection.beginTransaction();

            // Create member with Cloudinary URL
            const [memberResult] = await connection.execute(
                `INSERT INTO members
                (full_name, phone, email, gender, join_date, photo, is_active)
                VALUES (?, ?, ?, ?, ?, ?, 1)`,
                [
                    name,
                    mobile,
                    email ? String(email).trim() : null,
                    gender || null,
                    join_date,
                    req.file.path
                ]
            );

            const memberId = memberResult.insertId;

            // Determine membership details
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

                if (plans.length === 0) {
                    throw new Error("Selected membership plan was not found.");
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
                    throw new Error("Enter a valid custom plan name and duration.");
                }
            }

            if (
                !Number.isInteger(finalDuration) ||
                finalDuration < 1 ||
                finalDuration > 3650
            ) {
                throw new Error("Invalid membership duration.");
            }

            // Calculate expiry date
            const start = new Date(`${start_date}T00:00:00Z`);

            if (
                Number.isNaN(start.getTime()) ||
                start.toISOString().slice(0, 10) !== start_date
            ) {
                throw new Error("Invalid membership start date.");
            }

            const end = new Date(start);
            end.setUTCDate(end.getUTCDate() + finalDuration - 1);

            const endDate = end.toISOString().slice(0, 10);

            // Create membership
            const [membershipResult] = await connection.execute(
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

            const membershipId = membershipResult.insertId;

            // Optional first payment
            if (payment > 0) {
                const notes =
                    method === "PhonePe"
                        ? `PhonePe Transaction ID: ${transaction}`
                        : "Cash payment recorded by gym owner";

                await connection.execute(
                    `INSERT INTO payments
                    (membership_id, amount, payment_method, payment_date, notes)
                    VALUES (?, ?, ?, ?, ?)`,
                    [
                        membershipId,
                        payment,
                        method,
                        payment_date,
                        notes
                    ]
                );
            }

            await connection.commit();

            res.status(201).json({
                success: true,
                message: "Member, membership and first payment saved successfully!",
                member_id: memberId,
                membership_id: membershipId,
                end_date: endDate,
                total_fee: fee,
                total_paid: payment,
                remaining_balance: fee - payment
            });

        } catch (error) {
            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error("Rollback error:", rollbackError);
                }
            }

            await removeUploadedFile(req.file);

            console.error("Complete registration error:", error);

            res.status(500).json({
                success: false,
                message: error.message || "Unable to complete registration."
            });

        } finally {
            if (connection) connection.release();
        }
    }
);

// ======================================
// 2. ADD MEMBER ONLY
// ======================================

router.post(
    "/add",
    requireOwner,
    upload.single("photo"),
    async (req, res) => {
        try {
            const { full_name, phone, email, gender, join_date } = req.body;

            if (!full_name || !phone || !join_date || !req.file) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "Name, phone, joining date and photo are required."
                });
            }

            await db.execute(
                `INSERT INTO members
                (full_name, phone, email, gender, join_date, photo, is_active)
                VALUES (?, ?, ?, ?, ?, ?, 1)`,
                [
                    full_name.trim(),
                    phone.trim(),
                    email || null,
                    gender || null,
                    join_date,
                    req.file.path
                ]
            );

            res.status(201).json({
                success: true,
                message: "Member added successfully!"
            });

        } catch (error) {
            console.error("Add member error:", error);

            await removeUploadedFile(req.file);

            res.status(500).json({
                success: false,
                message: "Unable to add member."
            });
        }
    }
);

// ======================================
// 3. VIEW ACTIVE MEMBERS
// ======================================

router.get("/all", requireOwner, async (req, res) => {
    try {
        const [members] = await db.execute(
            `SELECT id, full_name, phone, email, gender,
                    join_date, photo
             FROM members
             WHERE is_active = 1
             ORDER BY id DESC`
        );

        res.json({ success: true, members });

    } catch (error) {
        console.error("Load members error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to load members."
        });
    }
});

// ======================================
// 4. EDIT MEMBER
// ======================================

router.put(
    "/:id",
    requireOwner,
    upload.single("photo"),
    async (req, res) => {
        try {
            const { full_name, phone, email, gender, join_date } = req.body;
            const memberId = Number(req.params.id);

            if (!Number.isInteger(memberId) || memberId < 1) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "Invalid member ID."
                });
            }

            if (!full_name || !phone || !join_date) {
                await removeUploadedFile(req.file);

                return res.status(400).json({
                    success: false,
                    message: "Name, phone and joining date are required."
                });
            }

            const [existing] = await db.execute(
                "SELECT id FROM members WHERE id = ? AND is_active = 1",
                [memberId]
            );

            if (existing.length === 0) {
                await removeUploadedFile(req.file);

                return res.status(404).json({
                    success: false,
                    message: "Member not found."
                });
            }

            if (req.file) {
                await db.execute(
                    `UPDATE members
                     SET full_name=?, phone=?, email=?, gender=?,
                         join_date=?, photo=?
                     WHERE id=? AND is_active=1`,
                    [
                        full_name.trim(),
                        phone.trim(),
                        email || null,
                        gender || null,
                        join_date,
                        req.file.path,
                        memberId
                    ]
                );
            } else {
                await db.execute(
                    `UPDATE members
                     SET full_name=?, phone=?, email=?, gender=?, join_date=?
                     WHERE id=? AND is_active=1`,
                    [
                        full_name.trim(),
                        phone.trim(),
                        email || null,
                        gender || null,
                        join_date,
                        memberId
                    ]
                );
            }

            res.json({
                success: true,
                message: "Member updated successfully!"
            });

        } catch (error) {
            console.error("Edit member error:", error);

            await removeUploadedFile(req.file);

            res.status(500).json({
                success: false,
                message: "Unable to update member."
            });
        }
    }
);

// ======================================
// 5. DEACTIVATE MEMBER
// ======================================

router.delete("/:id", requireOwner, async (req, res) => {
    try {
        const memberId = Number(req.params.id);

        if (!Number.isInteger(memberId) || memberId < 1) {
            return res.status(400).json({
                success: false,
                message: "Invalid member ID."
            });
        }

        const [result] = await db.execute(
            "UPDATE members SET is_active = 0 WHERE id = ? AND is_active = 1",
            [memberId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                success: false,
                message: "Member not found."
            });
        }

        res.json({
            success: true,
            message: "Member deactivated successfully!"
        });

    } catch (error) {
        console.error("Deactivate member error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to deactivate member."
        });
    }
});

module.exports = router;
