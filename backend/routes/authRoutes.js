const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");

const router = express.Router();

/* ================= REGISTER USER ================= */

router.post("/register", async (req, res) => {
  try {
    const { name, email, password, role, orgId, orgName } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ message: "All fields required" });
    }

    const existing = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    if (existing.rows.length > 0) {
      return res.status(400).json({ message: "Email already exists" });
    }

    let finalOrgId = orgId;
    let managerId = null; // 🔥 NEW

    // 🔥 ADMIN CREATES ORG
    if (role === "admin") {
      if (!orgId || !orgName) {
        return res.status(400).json({
          message: "Admin must provide org ID and org name",
        });
      }

      const orgCheck = await pool.query(
        "SELECT * FROM organizations WHERE id=$1",
        [orgId]
      );

      if (orgCheck.rows.length > 0) {
        return res.status(400).json({
          message: "Org ID already exists",
        });
      }

      await pool.query(
        "INSERT INTO organizations (id, name) VALUES ($1,$2)",
        [orgId, orgName]
      );
    }

    // 🔥 MANAGER JOINS EXISTING ORG
    // 🔥 MANAGER JOINS EXISTING ORG
if (role === "manager") {
  if (!orgId) {
    return res.status(400).json({
      message: "Organization ID required",
    });
  }

  const orgCheck = await pool.query(
    "SELECT * FROM organizations WHERE id=$1",
    [orgId]
  );

  if (!orgCheck.rows.length) {
    return res.status(400).json({
      message: "Invalid Organization ID",
    });
  }
}

    // 🔥 MEMBER CAN ONLY BE CREATED BY MANAGER
    if (role === "member") {
      const token = req.headers.authorization?.split(" ")[1];

      if (!token) {
        return res.status(401).json({ message: "Unauthorized" });
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (decoded.role !== "manager") {
        return res.status(403).json({
          message: "Only manager can create members",
        });
      }

      managerId = decoded.userId;     // 🔥 assign manager
      finalOrgId = decoded.orgId;     // 🔥 auto assign org from manager
    }

    const hashed = await bcrypt.hash(password, 10);

    // 🔥 UPDATED INSERT (added manager_id)
    await pool.query(
      `INSERT INTO users (name, email, password, org_id, role, manager_id)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [name, email, hashed, finalOrgId, role, managerId]
    );

    res.status(201).json({ message: "User registered successfully" });

  } catch (error) {
    console.error("Register Error:", error.message);
    res.status(500).json({ message: "Registration failed" });
  }
});

/* ================= LOGIN USER ================= */

router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: "Email and password required",
      });
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    if (!result.rows.length) {
      return res.status(401).json({ message: "User not found" });
    }

    const user = result.rows[0];

    const valid = await bcrypt.compare(password, user.password);

    if (!valid) {
      return res.status(401).json({ message: "Invalid password" });
    }

    const token = jwt.sign(
      {
        userId: user.id,
        orgId: user.org_id,
        role: user.role,
      },
      process.env.JWT_SECRET,
      { expiresIn: "1d" }
    );

    res.json({ token });

  } catch (error) {
    console.error("Login Error:", error.message);
    res.status(500).json({ message: "Server error during login" });
  }
});
router.get("/my-members", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "manager") {
      return res.status(403).json({ message: "Only managers allowed" });
    }

    const result = await pool.query(
      "SELECT id, name, email FROM users WHERE manager_id = $1",
      [decoded.userId]
    );

    res.json(result.rows);

  } catch (error) {
    console.error("Fetch members error:", error.message);
    res.status(500).json({ message: "Error fetching members" });
  }
});
/* ================= ADMIN VIEW ALL USERS ================= */

router.get("/all-users", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "admin") {
      return res.status(403).json({ message: "Only admin allowed" });
    }

    const result = await pool.query(
      `SELECT id, name, email, role, manager_id
       FROM users
       WHERE org_id = $1`,
      [decoded.orgId]
    );

    res.json(result.rows);

  } catch (error) {
    console.error("Admin fetch error:", error.message);
    res.status(500).json({ message: "Error fetching users" });
  }
});

module.exports = router;
