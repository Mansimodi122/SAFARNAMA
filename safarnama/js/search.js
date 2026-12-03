const from = document.getElementById("from");
const to = document.getElementById("to");
const preference = document.getElementById("preference");
const error = document.getElementById("error");
const chips = document.querySelectorAll(".chip");
const datalist = document.getElementById("places");

const query = new URLSearchParams(location.search);
from.value = query.get("from") || "Bhawarkuan, Indore";
to.value = query.get("to") || "Khargone";
preference.value = query.get("pref") || "cheapest";

const fallbackPlaces = Object.keys(typeof PLACES !== "undefined" ? PLACES : {});
function renderSuggestions(items) {
  const names = items.map(p => (typeof p === "string" ? p : p.name));
  const unique = [...new Set([...names, ...fallbackPlaces])];
  datalist.innerHTML = unique.map(p => `<option value="${escapeHtml(p)}">`).join("");
}

let searchTimer = null;
async function loadPlaces(q = "") {
  try {
    const data = await apiFetch(`/api/places/search?q=${encodeURIComponent(q)}`);
    renderSuggestions(data.places || []);
  } catch {
    renderSuggestions(fallbackPlaces);
  }
}

loadPlaces("");

const tidy = text => text.trim();

function highlightChip() {
  chips.forEach(c =>
    c.classList.toggle(
      "active",
      c.dataset.from.toLowerCase() === tidy(from.value).toLowerCase() &&
      c.dataset.to.toLowerCase() === tidy(to.value).toLowerCase()
    )
  );
}

chips.forEach(chip => chip.addEventListener("click", () => {
  from.value = chip.dataset.from;
  to.value = chip.dataset.to;
  error.hidden = true;
  highlightChip();
}));

document.querySelectorAll(".clear").forEach(button => button.addEventListener("click", () => {
  const input = document.getElementById(button.dataset.clear);
  input.value = "";
  input.focus();
  highlightChip();
}));

document.getElementById("swap").addEventListener("click", () => {
  [from.value, to.value] = [to.value, from.value];
  highlightChip();
});

[from, to].forEach(input => input.addEventListener("input", () => {
  error.hidden = true;
  highlightChip();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadPlaces(input.value), 220);
}));

document.getElementById("searchForm").addEventListener("submit", event => {
  event.preventDefault();
  const a = tidy(from.value), b = tidy(to.value);
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) {
    error.textContent = "Please enter two different places.";
    error.hidden = false;
    return;
  }
  location.href = "results.html?" + new URLSearchParams({ from: a, to: b, pref: preference.value });
});

highlightChip();
