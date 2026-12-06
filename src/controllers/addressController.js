const { pool } = require("../config/db");
const { parsePositiveInt } = require("../utils/cartWishlistHelper");
const { validateAddressPayload } = require("../utils/validators");

function sanitizeAddress(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    mobile_number: row.mobile_number,
    house_flat: row.house_flat,
    street_area: row.street_area,
    landmark: row.landmark || "",
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    address_type: row.address_type,
    is_default: Boolean(row.is_default),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function fetchUserAddresses(executor, userId) {
  const [rows] = await executor.query(
    `SELECT id, full_name, mobile_number, house_flat, street_area, landmark,
            city, state, pincode, address_type, is_default, created_at, updated_at
     FROM delivery_addresses
     WHERE user_id = ?
     ORDER BY is_default DESC, updated_at DESC, id DESC`,
    [userId]
  );
  return rows.map(sanitizeAddress);
}

/**
 * GET /api/addresses
 */
async function listAddresses(req, res, next) {
  try {
    const addresses = await fetchUserAddresses(pool, req.user.id);
    return res.json({
      success: true,
      addresses
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/addresses
 */
async function createAddress(req, res, next) {
  const check = validateAddressPayload(req.body);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }

  const data = check.value;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [existingCountRows] = await conn.query(
      "SELECT COUNT(*) AS cnt FROM delivery_addresses WHERE user_id = ? FOR UPDATE",
      [req.user.id]
    );
    const isFirst = Number(existingCountRows[0].cnt) === 0;
    const makeDefault = isFirst || data.is_default;

    if (makeDefault) {
      await conn.query(
        "UPDATE delivery_addresses SET is_default = FALSE WHERE user_id = ?",
        [req.user.id]
      );
    }

    const [insertRes] = await conn.query(
      `INSERT INTO delivery_addresses
         (user_id, full_name, mobile_number, house_flat, street_area, landmark, city, state, pincode, address_type, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        data.full_name,
        data.mobile_number,
        data.house_flat,
        data.street_area,
        data.landmark,
        data.city,
        data.state,
        data.pincode,
        data.address_type,
        makeDefault
      ]
    );

    await conn.commit();
    const addresses = await fetchUserAddresses(pool, req.user.id);
    const created = addresses.find((a) => a.id === insertRes.insertId) || null;

    return res.status(201).json({
      success: true,
      message: "Delivery address saved successfully.",
      address: created,
      addresses
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * PUT /api/addresses/:id
 */
async function updateAddress(req, res, next) {
  const addressId = parsePositiveInt(req.params.id);
  if (!addressId) {
    return res.status(400).json({ success: false, message: "Invalid address ID." });
  }

  const check = validateAddressPayload(req.body);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }

  const data = check.value;
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [existingRows] = await conn.query(
      "SELECT id, is_default FROM delivery_addresses WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE",
      [addressId, req.user.id]
    );
    if (!existingRows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Delivery address not found for your account."
      });
    }

    const keepOrMakeDefault = Boolean(existingRows[0].is_default) || data.is_default;
    if (data.is_default) {
      await conn.query(
        "UPDATE delivery_addresses SET is_default = FALSE WHERE user_id = ? AND id <> ?",
        [req.user.id, addressId]
      );
    }

    await conn.query(
      `UPDATE delivery_addresses
       SET full_name = ?, mobile_number = ?, house_flat = ?, street_area = ?, landmark = ?,
           city = ?, state = ?, pincode = ?, address_type = ?, is_default = ?
       WHERE id = ? AND user_id = ?`,
      [
        data.full_name,
        data.mobile_number,
        data.house_flat,
        data.street_area,
        data.landmark,
        data.city,
        data.state,
        data.pincode,
        data.address_type,
        keepOrMakeDefault,
        addressId,
        req.user.id
      ]
    );

    await conn.commit();
    const addresses = await fetchUserAddresses(pool, req.user.id);
    const updated = addresses.find((a) => a.id === addressId) || null;

    return res.json({
      success: true,
      message: "Delivery address updated successfully.",
      address: updated,
      addresses
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * PATCH /api/addresses/:id/default
 */
async function setDefaultAddress(req, res, next) {
  const addressId = parsePositiveInt(req.params.id);
  if (!addressId) {
    return res.status(400).json({ success: false, message: "Invalid address ID." });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.query(
      "SELECT id FROM delivery_addresses WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE",
      [addressId, req.user.id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Delivery address not found for your account."
      });
    }

    await conn.query("UPDATE delivery_addresses SET is_default = FALSE WHERE user_id = ?", [req.user.id]);
    await conn.query(
      "UPDATE delivery_addresses SET is_default = TRUE WHERE id = ? AND user_id = ?",
      [addressId, req.user.id]
    );

    await conn.commit();
    const addresses = await fetchUserAddresses(pool, req.user.id);
    return res.json({
      success: true,
      message: "Default delivery address updated.",
      addresses
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

/**
 * DELETE /api/addresses/:id
 */
async function deleteAddress(req, res, next) {
  const addressId = parsePositiveInt(req.params.id);
  if (!addressId) {
    return res.status(400).json({ success: false, message: "Invalid address ID." });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [rows] = await conn.query(
      "SELECT id, is_default FROM delivery_addresses WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE",
      [addressId, req.user.id]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "Delivery address not found for your account."
      });
    }

    const wasDefault = Boolean(rows[0].is_default);
    await conn.query("DELETE FROM delivery_addresses WHERE id = ? AND user_id = ?", [addressId, req.user.id]);

    if (wasDefault) {
      await conn.query(
        `UPDATE delivery_addresses
         SET is_default = TRUE
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 1`,
        [req.user.id]
      );
    }

    await conn.commit();
    const addresses = await fetchUserAddresses(pool, req.user.id);
    return res.json({
      success: true,
      message: "Delivery address deleted.",
      addresses
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_e) {
        // Ignore rollback failure
      }
    }
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = {
  fetchUserAddresses,
  listAddresses,
  createAddress,
  updateAddress,
  setDefaultAddress,
  deleteAddress
};
