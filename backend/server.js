console.log("🔥🔥 THIS IS THE NEW SERVER FILE 🔥🔥");
  require("dotenv").config();

  const express = require("express");
  const http = require("http");
  const cors = require("cors");
  const { Server } = require("socket.io");
  const WebSocket = require("ws");
  const axios = require("axios");
  const jwt = require("jsonwebtoken");

  const pool = require("./config/db");
  const authRoutes = require("./routes/authRoutes");

  const app = express();


  app.use(cors());
  app.use(express.json());



  app.use("/auth", authRoutes);
  app.get("/org/all", async (req, res) => {
    try {
      const token = req.headers.authorization?.split(" ")[1];
      if (!token) return res.status(401).json({ message: "No token" });

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (decoded.role !== "admin") {
        return res.status(403).json({ message: "Only admin allowed" });
      }

      const result = await pool.query(
        "SELECT * FROM organizations ORDER BY id DESC"
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch org error:", error.message);
      res.status(500).json({ message: "Failed to fetch organizations" });
    }
  });app.get("/members/my", async (req, res) => {
    try {
      const token = req.headers.authorization?.split(" ")[1];
      if (!token) return res.status(401).json({ message: "No token" });

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (decoded.role !== "manager") {
        return res.status(403).json({ message: "Only manager allowed" });
      }

      const result = await pool.query(
        "SELECT id, name, email FROM users WHERE manager_id = $1",
        [decoded.userId]
      );

      res.json(result.rows);
    } catch (error) {
      console.error("Fetch members error:", error.message);
      res.status(500).json({ message: "Failed to fetch members" });
    }
  });
  app.post("/groups/:groupId/add-members", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { groupId } = req.params;
    const { members } = req.body; // array of userIds

    // Check if requester is admin of this group
    const roleCheck = await pool.query(
      `SELECT role FROM group_members
       WHERE group_id=$1 AND user_id=$2`,
      [groupId, decoded.userId]
    );

    if (
      roleCheck.rows.length === 0 ||
      roleCheck.rows[0].role !== "admin"
    ) {
      return res.status(403).json({ message: "Only admin can add members" });
    }

    for (let userId of members) {
      await pool.query(
        `INSERT INTO group_members (group_id, user_id, role)
         VALUES ($1,$2,'member')
         ON CONFLICT (group_id, user_id) DO NOTHING`,
        [groupId, userId]
      );
    }

    res.json({ message: "Members added successfully" });

  } catch (err) {
    console.error("Add members error:", err.message);
    res.status(500).json({ message: "Failed to add members" });
  }
});
app.get("/users/all", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "admin") {
      return res.status(403).json({ message: "Only admin allowed" });
    }

    const result = await pool.query(
      "SELECT id, name, role FROM users WHERE role != 'admin'"
    );

    res.json(result.rows);

  } catch (err) {
    res.status(500).json({ message: "Failed to fetch users" });
  }
});
  app.get("/groups/:groupId/messages", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const { groupId } = req.params;

    const check = await pool.query(
      `SELECT * FROM group_members
       WHERE group_id=$1 AND user_id=$2`,
      [groupId, decoded.userId]
    );

    if (check.rows.length === 0) {
      return res.status(403).json({ message: "Not in group" });
    }

    const result = await pool.query(
  `SELECT 
    gm.*, 
    u.name,
    (
      SELECT COUNT(*) 
      FROM group_message_seen gms 
      WHERE gms.message_id = gm.id
    ) AS seen_count,
    (
      SELECT COUNT(*) 
      FROM group_members gm2 
      WHERE gm2.group_id = gm.group_id
    ) AS total_members
  FROM group_messages gm
  JOIN users u ON gm.sender_id = u.id
  WHERE gm.group_id=$1
  ORDER BY gm.created_at ASC`,
  [groupId]
);

    res.json(result.rows);

  } catch (err) {
    res.status(500).json({ message: "Failed to load messages" });
  }
});
app.get("/groups/my", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const result = await pool.query(
      `SELECT g.*
       FROM groups g
       JOIN group_members gm ON g.id = gm.group_id
       WHERE gm.user_id = $1`,
      [decoded.userId]
    );

    res.json(result.rows);

  } catch (err) {
    console.error("Fetch groups error:", err.message);
    res.status(500).json({ message: "Failed to fetch groups" });
  }
});
app.post("/groups/create", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "admin") {
      return res.status(403).json({ message: "Only admin can create group" });
    }

    const { name, members } = req.body; 
    // members = array of userIds

    // 1️⃣ Create group
    const groupResult = await pool.query(
      "INSERT INTO groups (name, created_by) VALUES ($1,$2) RETURNING *",
      [name, decoded.userId]
    );

    const group = groupResult.rows[0];

    // 2️⃣ Add admin as member
    await pool.query(
      `INSERT INTO group_members (group_id, user_id, role)
       VALUES ($1,$2,$3)`,
      [group.id, decoded.userId, "admin"]
    );

    // 3️⃣ Add selected users
    for (let userId of members) {
      const userResult = await pool.query(
        "SELECT role FROM users WHERE id=$1",
        [userId]
      );

      if (userResult.rows.length === 0) continue;

      await pool.query(
        `INSERT INTO group_members (group_id, user_id, role)
         VALUES ($1,$2,$3)`,
        [group.id, userId, userResult.rows[0].role]
      );
    }

    res.json(group);

  } catch (err) {
    console.error("Create group error:", err.message);
    res.status(500).json({ message: "Group creation failed" });
  }
}); 

  app.post("/org/create", async (req, res) => {
    try {
      const { name } = req.body;
      const token = req.headers.authorization?.split(" ")[1];

      if (!token) {
        return res.status(401).json({ message: "No token" });
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (decoded.role !== "admin") {
        return res.status(403).json({
          message: "Only admin can create organization",
        });
      }

      const result = await pool.query(
        "INSERT INTO organizations (name) VALUES ($1) RETURNING *",
        [name]
      );

      res.json(result.rows[0]);

    } catch (error) {
      console.error("Org creation error:", error.message);
      res.status(500).json({ message: "Org creation failed" });
    }
  });
  app.get("/auth/me", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const result = await pool.query(
      "SELECT id, name, role, manager_id FROM users WHERE id = $1",
      [decoded.userId]
    );

    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch user" });
  }
});
app.get("/managers/all", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "admin") {
      return res.status(403).json({ message: "Only admin allowed" });
    }

    const result = await pool.query(
      "SELECT id, name, email FROM users WHERE role = 'manager'"
    );

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch managers" });
  }
});

  app.get("/chat/:userId", async (req, res) => {
    try {
      const token = req.headers.authorization?.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      const currentUserId = decoded.userId;
      const otherUserId = req.params.userId;

      const result = await pool.query(
        `SELECT * FROM messages1
        WHERE (sender_id=$1 AND receiver_id=$2)
            OR (sender_id=$2 AND receiver_id=$1)
        ORDER BY created_at ASC`,
        [currentUserId, otherUserId]
      );

      res.json(result.rows);

    } catch (err) {
      res.status(500).json({ message: "Failed to fetch chat" });
    }
  });


  const server = http.createServer(app);

  const io = new Server(server, {
    cors: { origin: "*" },
  });



  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("No token provided"));
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.user = decoded;
      next();
    } catch {
      next(new Error("Invalid token"));
    }
  });



  io.on("connection", async (socket) => {
    console.log("Client connected:", socket.id);
    

    
    const { role, userId, orgId } = socket.user;
    socket.join(`user_${userId}`);
    console.log(`User joined personal room: user_${userId}`);

    let dgSocket = null;
    let targetLang = "Telugu";

    socket.on("start-stream", async (data) => {
      if (dgSocket) return;

      if (data?.targetLang) {
        targetLang = data.targetLang;
      }

      // 🔥 Fetch manager_id ONLY when needed
      let managerId = null;

      try {
        if (role === "member") {
          const userResult = await pool.query(
            "SELECT manager_id FROM users WHERE id = $1",
            [userId]
          );
          managerId = userResult.rows[0]?.manager_id;
        }
      } catch (err) {
        console.error("Manager fetch error:", err.message);
      }
  console.log("User connected:");
  console.log("Role:", role);
  console.log("User ID:", userId);
  console.log("Manager ID:", managerId);
      // 🔐 Assign rooms here (not during connection)
      if (role === "admin") {
        socket.join(`org_${orgId}`);
      }

      if (role === "manager") {
        socket.join(`manager_${userId}`);
      }

      if (role === "member") {
        socket.join(`manager_${managerId}`);
      }

      console.log("Starting Deepgram stream...");

      dgSocket = new WebSocket(
        "wss://api.deepgram.com/v1/listen?model=nova-2&encoding=linear16&sample_rate=48000",
        {
          headers: {
            Authorization: `Token ${process.env.DEEPGRAM_API_KEY}`,
          },
        }
      );

      dgSocket.on("open", () => {
        console.log("Deepgram connected");
      });
  console.log("Joined rooms:", socket.rooms);
      dgSocket.on("message", async (data) => {
        try {
          const message = JSON.parse(data.toString());
          const transcript =
            message.channel?.alternatives?.[0]?.transcript;

          if (!transcript || transcript.trim() === "") return;

          const response = await axios.post(
            "https://openrouter.ai/api/v1/chat/completions",
            {
              model: "openai/gpt-4o-mini",
              messages: [
                {
                  role: "system",
                  content: `Translate into ${targetLang}. Only return translated sentence.`,
                },
                {
                  role: "user",
                  content: transcript,
                },
              ],
            },
            {
              headers: {
                Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
                "Content-Type": "application/json",
              },
            }
          );

          const translated =
            response.data.choices[0].message.content;

          await pool.query(
            `INSERT INTO captions (org_id, user_id, original, translated)
            VALUES ($1,$2,$3,$4)`,
            [orgId, userId, transcript, translated]
          );
  console.log("Emitting caption to room:");

  if (role === "manager") {
    console.log(`manager_${userId}`);
  }

  if (role === "member") {
    console.log(`manager_${managerId}`);
  }
          // 🔐 Emit based on role
          if (role === "admin") {
            io.to(`org_${orgId}`).emit("caption", {
              original: transcript,
              translated,
            });
          }

          // if (role === "manager") {
          //   io.to(`manager_${userId}`).emit("caption", {
          //     original: transcript,
          //     translated,
          //   });
          // }

          // if (role === "member") {
          //   io.to(`manager_${managerId}`).emit("caption", {
          //     original: transcript,
          //     translated,
          //   });
          // }
          let roomId = null;

  if (role === "manager") {
    roomId = `manager_${userId}`;
  }

  if (role === "member") {
    roomId = `manager_${managerId}`;
  }

  if (roomId) {
    io.to(roomId).emit("caption", {
      original: transcript,
      translated,
    });
  }

        } catch (err) {
          console.error(
            "OpenRouter Error:",
            err.response?.data || err.message
          );
        }
      });

      dgSocket.on("error", (err) => {
        console.error("Deepgram error:", err.message);
      });

      dgSocket.on("close", () => {
        console.log("Deepgram closed");
        dgSocket = null;
      });
    });

    socket.on("audio-data", (chunk) => {
      if (dgSocket && dgSocket.readyState === WebSocket.OPEN) {
        dgSocket.send(Buffer.from(chunk));
      }
    });
    socket.on("send-message", async ({ receiverId, message }) => {
  try {
    const { userId } = socket.user;

    const result = await pool.query(
      `INSERT INTO messages1 (sender_id, receiver_id, message)
       VALUES ($1,$2,$3)
       RETURNING *`,
      [userId, receiverId, message]
    );

    const newMessage = result.rows[0]; // 🔥 YOU MISSED THIS

    io.to(`user_${receiverId}`).emit("receive-message", newMessage);
    io.to(`user_${userId}`).emit("receive-message", newMessage);

  } catch (err) {
    console.error("Chat error:", err.message);
  }
});

  socket.on("mark-seen", async ({ senderId }) => {
  const { userId } = socket.user;

  await pool.query(
    `UPDATE messages1
     SET seen = true
     WHERE sender_id = $1 AND receiver_id = $2`,
    [senderId, userId]
  );

  io.to(`user_${senderId}`).emit("messages-seen", {
    by: userId
  });
});
// Join all groups this user belongs to
const groups = await pool.query(
  "SELECT group_id FROM group_members WHERE user_id = $1",
  [userId]
);

groups.rows.forEach(g => {
  socket.join(`group_${g.group_id}`);
});
socket.on("send-group-message", async ({ groupId, message }) => {
  try {
    const { userId } = socket.user;

    // Verify user belongs to group
    const check = await pool.query(
      `SELECT * FROM group_members
       WHERE group_id=$1 AND user_id=$2`,
      [groupId, userId]
    );

    if (check.rows.length === 0) return;

    const result = await pool.query(
      `INSERT INTO group_messages (group_id, sender_id, message)
       VALUES ($1,$2,$3)
       RETURNING *`,
      [groupId, userId, message]
    );

    const newMessage = result.rows[0];

    io.to(`group_${groupId}`).emit("receive-group-message", newMessage);

  } catch (err) {
    console.error("Group chat error:", err.message);
  }
});

socket.on("delete-for-me", ({ messageId }) => {
  try {
    if (!messageId) return;

    // Only remove from this user's UI
    socket.emit("message-deleted-for-me", { messageId });

  } catch (err) {
    console.error("Delete for me error:", err.message);
  }
});
socket.on("add-reaction", async ({ messageId, reaction }) => {
  await pool.query(
    `UPDATE messages1 SET reaction=$1 WHERE id=$2`,
    [reaction, messageId]
  );

  const result = await pool.query(
  "SELECT sender_id, receiver_id FROM messages1 WHERE id=$1",
  [messageId]
);

if (result.rows.length === 0) return;

const msg = result.rows[0];

io.to(`user_${msg.sender_id}`).emit("reaction-updated", { messageId, reaction });
io.to(`user_${msg.receiver_id}`).emit("reaction-updated", { messageId, reaction });
});
socket.on("delete-for-everyone", async ({ messageId }) => {
  try {
    if (!messageId) return;

    const result = await pool.query(
      "SELECT sender_id, receiver_id FROM messages1 WHERE id = $1",
      [messageId]
    );

    if (result.rows.length === 0) return;

    const msg = result.rows[0];

    await pool.query(
      "UPDATE messages1 SET deleted_for_everyone = true WHERE id = $1",
      [messageId]
    );

    io.to(`user_${msg.sender_id}`).emit("message-deleted", {
      messageId,
    });

    io.to(`user_${msg.receiver_id}`).emit("message-deleted", {
      messageId,
    });

  } catch (err) {
    console.error("Delete for everyone error:", err.message);
  }
});
socket.on("delete-group-for-everyone", async ({ messageId }) => {
  try {
    const result = await pool.query(
      "SELECT group_id FROM group_messages WHERE id=$1",
      [messageId]
    );

    if (result.rows.length === 0) return;

    const groupId = result.rows[0].group_id;

    await pool.query(
      "UPDATE group_messages SET deleted_for_everyone = true WHERE id=$1",
      [messageId]
    );

    io.to(`group_${groupId}`).emit("group-message-deleted", {
      messageId,
    });

  } catch (err) {
    console.error("Group delete error:", err.message);
  }
});
socket.on("delete-group-for-me", ({ messageId }) => {
  socket.emit("group-message-deleted-for-me", { messageId });
});
socket.on("mark-group-seen", async ({ groupId }) => {
  try {
    const { userId } = socket.user;

    console.log("🔥 mark-group-seen called");
    console.log("User:", userId);
    console.log("Group:", groupId);

    const messages = await pool.query(
      `SELECT id FROM group_messages
       WHERE group_id=$1 AND sender_id != $2`,
      [groupId, userId]
    );

    console.log("Messages to mark seen:", messages.rows);

    for (let msg of messages.rows) {
      await pool.query(
        `INSERT INTO group_message_seen (message_id, user_id)
         VALUES ($1,$2)
         ON CONFLICT DO NOTHING`,
        [msg.id, userId]
      );
    }

    console.log("✅ Seen rows inserted");

    io.to(`group_${groupId}`).emit("group-seen-updated");

  } catch (err) {
    console.error("Group seen error:", err.message);
  }
});
socket.on("add-group-reaction", async ({ messageId, reaction }) => {
  const result = await pool.query(
    "UPDATE group_messages SET reaction=$1 WHERE id=$2 RETURNING group_id",
    [reaction, messageId]
  );

  if (result.rows.length === 0) return;

  const groupId = result.rows[0].group_id;

  io.to(`group_${groupId}`).emit("group-reaction-updated", {
    messageId,
    reaction,
  });
});

    socket.on("disconnect", () => {
      console.log("Client disconnected:", socket.id);
      if (dgSocket) dgSocket.close();
    });
  });

  server.listen(process.env.PORT || 5000, () => {
    console.log("Server running on port 5000");
  });
