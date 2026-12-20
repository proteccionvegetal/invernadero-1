"use strict";
const deployment = window.AMBIENTE_CONFIG || {};
if (deployment.profile) {
  document.documentElement.dataset.zone = deployment.profile;
  document.title = "Guía · " + deployment.title;
  document.getElementById("guide-brand").textContent = deployment.title;
  document.getElementById("guide-summary").textContent = "Usá este simulador para probar la lógica de automatización de este ambiente y ver avisos ficticios, sin conectar equipos reales ni usar Telegram.";
  document.getElementById("guide-welcome").textContent = "Abrí el panel y explorá las lecturas, los ajustes y las perturbaciones disponibles para este ambiente.";
  document.getElementById("guide-areas").textContent = "02 · Qué podés probar";
  for (const row of document.querySelectorAll("[data-profile]")) if (row.dataset.profile !== deployment.profile) row.remove();
}
