const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MOBILE_REGEX = /^[6-9]\d{9}$/;

/**
 * Trims and lowercases an email address and checks basic format validity.
 */
function validateEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized || normalized.length > 160 || !EMAIL_REGEX.test(normalized)) {
    return { valid: false, value: normalized, message: "Please enter a valid email address." };
  }
  return { valid: true, value: normalized };
}

/**
 * Normalizes and validates an Indian 10-digit mobile number (accepts optional +91 or 0 prefix).
 */
function validateMobile(mobile) {
  let digits = String(mobile || "").replace(/[\s\-()]/g, "");
  if (digits.startsWith("+91")) {
    digits = digits.slice(3);
  } else if (digits.startsWith("91") && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0") && digits.length === 11) {
    digits = digits.slice(1);
  }

  if (!MOBILE_REGEX.test(digits)) {
    return {
      valid: false,
      value: digits,
      message: "Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9."
    };
  }
  return { valid: true, value: digits };
}

/**
 * Validates customer full name length and allowed content.
 */
function validateFullName(name) {
  const cleaned = String(name || "").trim().replace(/\s+/g, " ");
  if (cleaned.length < 2 || cleaned.length > 120) {
    return {
      valid: false,
      value: cleaned,
      message: "Full name must be between 2 and 120 characters."
    };
  }
  return { valid: true, value: cleaned };
}

/**
 * Enforces password complexity: min 8 chars, uppercase, lowercase, digit, special char.
 */
function validatePasswordStrength(password) {
  const value = String(password || "");
  const issues = [];

  if (value.length < 8) issues.push("at least 8 characters");
  if (value.length > 128) issues.push("at most 128 characters");
  if (!/[A-Z]/.test(value)) issues.push("one uppercase letter");
  if (!/[a-z]/.test(value)) issues.push("one lowercase letter");
  if (!/\d/.test(value)) issues.push("one number");
  if (!/[^A-Za-z0-9]/.test(value)) issues.push("one special character");

  if (issues.length > 0) {
    return {
      valid: false,
      message: `Password must include ${issues.join(", ")}.`
    };
  }
  return { valid: true };
}

const PINCODE_REGEX = /^[1-9]\d{5}$/;

/**
 * Validates and normalizes a complete Indian delivery address payload.
 */
function validateAddressPayload(body = {}) {
  const fullNameCheck = validateFullName(body.full_name);
  if (!fullNameCheck.valid) {
    return { valid: false, message: fullNameCheck.message };
  }

  const mobileCheck = validateMobile(body.mobile_number ?? body.mobile ?? body.phone);
  if (!mobileCheck.valid) {
    return { valid: false, message: mobileCheck.message };
  }

  const houseFlat = String(body.house_flat || "").trim().replace(/\s+/g, " ");
  if (houseFlat.length < 1 || houseFlat.length > 120) {
    return { valid: false, message: "House or flat number is required (1–120 characters)." };
  }

  const streetArea = String(body.street_area || "").trim().replace(/\s+/g, " ");
  if (streetArea.length < 3 || streetArea.length > 220) {
    return { valid: false, message: "Street and area must be between 3 and 220 characters." };
  }

  const landmarkRaw = String(body.landmark || "").trim().replace(/\s+/g, " ");
  if (landmarkRaw.length > 160) {
    return { valid: false, message: "Landmark must be 160 characters or fewer." };
  }

  const city = String(body.city || "").trim().replace(/\s+/g, " ");
  if (city.length < 2 || city.length > 80) {
    return { valid: false, message: "City must be between 2 and 80 characters." };
  }

  const state = String(body.state || "").trim().replace(/\s+/g, " ");
  if (state.length < 2 || state.length > 80) {
    return { valid: false, message: "State must be between 2 and 80 characters." };
  }

  const pincode = String(body.pincode || "").trim();
  if (!PINCODE_REGEX.test(pincode)) {
    return { valid: false, message: "Please enter a valid 6-digit PIN code." };
  }

  const typeRaw = String(body.address_type || "Home").trim().toLowerCase();
  let addressType = null;
  if (typeRaw === "home") addressType = "Home";
  else if (typeRaw === "work") addressType = "Work";
  if (!addressType) {
    return { valid: false, message: "Address type must be either 'Home' or 'Work'." };
  }

  return {
    valid: true,
    value: {
      full_name: fullNameCheck.value,
      mobile_number: mobileCheck.value,
      house_flat: houseFlat,
      street_area: streetArea,
      landmark: landmarkRaw || null,
      city,
      state,
      pincode,
      address_type: addressType,
      is_default: Boolean(body.is_default)
    }
  };
}

module.exports = {
  validateEmail,
  validateMobile,
  validateFullName,
  validatePasswordStrength,
  validateAddressPayload
};
