const form = document.getElementById("loginForm");
const username = document.getElementById("username");
const password = document.getElementById("password");
const fullName = document.getElementById("fullName");
const studentLinkCode = document.getElementById("studentLinkCode");
const remember = document.getElementById("remember");
const error = document.getElementById("error");
const authTitle = document.getElementById("authTitle");
const authWelcome = document.getElementById("authWelcome");
const registerFields = document.getElementById("registerFields");
const loginOptions = document.getElementById("loginOptions");
const studentLinkField = document.getElementById("studentLinkField");
const submitBtn = document.getElementById("submitBtn");

let mode = "login";
username.value = store.get("safarnamaRemember") || "";
remember.checked = Boolean(username.value);

function setMode(nextMode) {
  mode = nextMode;
  error.hidden = true;
  document.querySelectorAll(".auth-tab").forEach(tab => {
    tab.classList.toggle("active", tab.dataset.mode === mode);
  });
  const isRegister = mode === "register";
  registerFields.hidden = !isRegister;
  loginOptions.hidden = isRegister;
  authTitle.textContent = isRegister ? "Create Safarnama Account" : "Login to Safarnama";
  authWelcome.textContent = isRegister
    ? "For first-time travelers & parents tracking them safely."
    : "Welcome back! 👋";
  password.placeholder = isRegister
    ? "Min 8 chars (A-Z, a-z, 0-9)"
    : "Enter password";
  password.autocomplete = isRegister ? "new-password" : "current-password";
  submitBtn.textContent = isRegister ? "Create Account →" : "Login →";
}

document.querySelectorAll(".auth-tab").forEach(tab => {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
});

document.querySelectorAll('input[name="role"]').forEach(radio => {
  radio.addEventListener("change", () => {
    studentLinkField.hidden = radio.value !== "parent" || !radio.checked;
  });
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  error.hidden = true;
  const name = username.value.trim();
  if (!name || !password.value) {
    error.textContent = "Please enter both username and password.";
    error.hidden = false;
    return;
  }

  submitBtn.disabled = true;
  const oldLabel = submitBtn.textContent;
  submitBtn.textContent = mode === "register" ? "Creating account..." : "Logging in...";

  try {
    let data;
    if (mode === "register") {
      const role = document.querySelector('input[name="role"]:checked')?.value || "student";
      data = await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          username: name,
          password: password.value,
          fullName: fullName.value.trim() || name,
          role,
          studentLinkCode: studentLinkCode.value.trim()
        })
      });
    } else {
      data = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: name, password: password.value })
      });
    }

    setAuthSession(data);
    if (remember.checked) {
      store.set("safarnamaRemember", name);
    } else {
      store.remove("safarnamaRemember");
    }

    if (data.user?.role === "parent") {
      location.href = "pages/track.html";
    } else {
      location.href = "pages/search.html";
    }
  } catch (err) {
    error.textContent = err.message || "Authentication failed.";
    error.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = oldLabel;
  }
});

document.getElementById("guest").addEventListener("click", () => {
  clearAuthSession();
  store.set("safarnamaUser", "Guest");
  location.href = "pages/search.html";
});

document.getElementById("forgot").addEventListener("click", async () => {
  const user = username.value.trim();
  if (!user) {
    toast("Enter your username first, then click Forgot password.");
    username.focus();
    return;
  }
  try {
    const res = await apiFetch("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ username: user })
    });
    toast(res.message || "If an account exists, a reset code has been sent.");
    const code = prompt(`Enter the 6-digit password reset code for ${user}:`);
    if (!code) return;
    const nextPass = prompt("Enter your new password (min 8 chars, include uppercase, lowercase, and a number):");
    if (!nextPass) return;
    await apiFetch("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ username: user, code: code.trim(), newPassword: nextPass })
    });
    toast("Password updated! You can log in now.");
  } catch (err) {
    toast(err.message || "Unable to reset password.");
  }
});
