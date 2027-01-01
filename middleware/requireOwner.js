
function requireOwner(req, res, next) {
    if (!req.session || !req.session.ownerId) {
        return res.status(401).json({
            success: false,
            message: "Please login first"
        });
    }

    next();
}

module.exports = requireOwner;
