document.addEventListener("DOMContentLoaded", () => {
  if (sessionStorage.getItem("siag_user")) {
    window.location.href = "dashboard.html";
    return;
  }

  const loader = document.getElementById("loader");
  const loginBox = document.getElementById("loginBox");
  const twoFactorBox = document.getElementById("twoFactorBox");
  const resetBox = document.getElementById("resetBox");

  let pendingCredentials = null;

  function showAlert(elId, msg, isError = true) {
    const el = document.getElementById(elId);
    el.textContent = msg;
    el.className = `alert ${isError ? "alert-error" : "alert-success"}`;
    el.classList.remove("hidden");
  }

  function hideAlert(elId) {
    const el = document.getElementById(elId);
    el.textContent = "";
    el.classList.add("hidden");
  }

  async function postApi(payload) {
    loader.classList.add("active");
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        redirect: "follow",
        body: JSON.stringify(payload)
      });
      const text = await res.text();
      return JSON.parse(text);
    } finally {
      loader.classList.remove("active");
    }
  }

  // PASO 1: Validar usuario y contraseña y solicitar envío de código 2FA
  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert("alertBox");

    const usuario = document.getElementById("usuario").value.trim();
    const clave = document.getElementById("clave").value;

    const resp = await postApi({ action: "login", usuario, clave });

    if (resp.success && resp.require2FA) {
      pendingCredentials = { usuario, clave };
      document.getElementById("twoFactorUser").value = resp.usuario;
      document.getElementById("twoFactorCode").value = "";

      loginBox.classList.add("hidden");
      twoFactorBox.classList.remove("hidden");
      showAlert("twoFactorAlert", resp.message, false);
      document.getElementById("twoFactorCode").focus();
    } else if (resp.success && resp.user) {
      sessionStorage.setItem("siag_user", JSON.stringify(resp.user));
      window.location.href = "dashboard.html";
    } else {
      showAlert("alertBox", resp.message || "No fue posible iniciar sesión.", true);
    }
  });

  // PASO 2: Verificar código 2FA enviado al correo
  document.getElementById("twoFactorForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert("twoFactorAlert");

    const usuario = document.getElementById("twoFactorUser").value.trim();
    const code = document.getElementById("twoFactorCode").value.trim();

    const resp = await postApi({ action: "verify2FA", usuario, code });

    if (resp.success && resp.user) {
      pendingCredentials = null;
      sessionStorage.setItem("siag_user", JSON.stringify(resp.user));
      window.location.href = "dashboard.html";
    } else {
      showAlert("twoFactorAlert", resp.message || "Código inválido.", true);
      if (resp.expired) {
        pendingCredentials = null;
        setTimeout(() => {
          twoFactorBox.classList.add("hidden");
          loginBox.classList.remove("hidden");
          showAlert("alertBox", resp.message, true);
        }, 1800);
      }
    }
  });

  // Reenviar código 2FA
  document.getElementById("btnResend2FA").addEventListener("click", async () => {
    if (!pendingCredentials) {
      twoFactorBox.classList.add("hidden");
      loginBox.classList.remove("hidden");
      showAlert("alertBox", "Por favor ingrese nuevamente su usuario y contraseña.", true);
      return;
    }

    const resp = await postApi({
      action: "login",
      usuario: pendingCredentials.usuario,
      clave: pendingCredentials.clave
    });

    if (resp.success && resp.require2FA) {
      document.getElementById("twoFactorCode").value = "";
      showAlert("twoFactorAlert", "Nuevo código enviado. " + resp.message, false);
      document.getElementById("twoFactorCode").focus();
    } else {
      showAlert("twoFactorAlert", resp.message || "No se pudo reenviar el código.", true);
    }
  });

  // Volver desde pantalla 2FA al login
  document.getElementById("btnBackFrom2FA").addEventListener("click", () => {
    pendingCredentials = null;
    document.getElementById("twoFactorCode").value = "";
    hideAlert("twoFactorAlert");
    hideAlert("alertBox");
    twoFactorBox.classList.add("hidden");
    loginBox.classList.remove("hidden");
  });

  // Restablecimiento de contraseña
  document.getElementById("btnShowReset").addEventListener("click", () => {
    hideAlert("alertBox");
    hideAlert("resetAlert");
    loginBox.classList.add("hidden");
    resetBox.classList.remove("hidden");
  });

  document.getElementById("btnBackLogin").addEventListener("click", () => {
    hideAlert("resetAlert");
    hideAlert("alertBox");
    resetBox.classList.add("hidden");
    loginBox.classList.remove("hidden");
  });

  document.getElementById("requestCodeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const usuarioOrEmail = document.getElementById("resetQuery").value;
    const resp = await postApi({ action: "requestReset", usuarioOrEmail });
    if (resp.success) {
      showAlert("resetAlert", resp.message, false);
      document.getElementById("resetTargetUser").value = resp.usuario;
      document.getElementById("confirmResetForm").classList.remove("hidden");
    } else {
      showAlert("resetAlert", resp.message, true);
    }
  });

  document.getElementById("confirmResetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const usuarioOrEmail = document.getElementById("resetTargetUser").value;
    const token = document.getElementById("resetToken").value;
    const nuevaClave = document.getElementById("newPassword").value;

    const resp = await postApi({ action: "confirmReset", usuarioOrEmail, token, nuevaClave });
    if (resp.success) {
      showAlert("resetAlert", resp.message, false);
      setTimeout(() => {
        document.getElementById("btnBackLogin").click();
      }, 2000);
    } else {
      showAlert("resetAlert", resp.message, true);
    }
  });
});
