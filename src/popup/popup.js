const list = document.getElementById("tweaks");
const template = document.getElementById("tweak-row");
const optionTemplate = document.getElementById("tweak-option");

document.getElementById("version").textContent = `v${chrome.runtime.getManifest().version}`;

function setToggle(button, on) {
  button.setAttribute("aria-checked", String(on));
  button.querySelector(".toggle-status").textContent = on ? "On" : "Off";
}

// A segmented control (radio group) for a tweak's extra choice.
function buildOption(option, current) {
  const el = optionTemplate.content.firstElementChild.cloneNode(true);
  const name = el.querySelector(".option-name");
  const group = el.querySelector(".segmented");
  name.textContent = option.name;
  name.id = `option-${option.id}`;
  group.setAttribute("aria-labelledby", name.id);

  const select = (value) => {
    for (const button of group.children) {
      const on = button.dataset.value === value;
      button.setAttribute("aria-checked", String(on));
      button.tabIndex = on ? 0 : -1;
    }
  };

  for (const choice of option.choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "segment";
    button.setAttribute("role", "radio");
    button.dataset.value = choice.value;
    button.textContent = choice.label;
    button.addEventListener("click", () => {
      select(choice.value);
      chrome.storage.sync.set({ [option.id]: choice.value });
    });
    group.append(button);
  }

  group.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const buttons = [...group.children];
    const next = buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });

  select(option.choices.some((choice) => choice.value === current) ? current : option.default);
  return el;
}

chrome.storage.sync.get(globalThis.GITHUB_TWEAKS_DEFAULTS).then((settings) => {
  for (const tweak of globalThis.GITHUB_TWEAKS) {
    const row = template.content.firstElementChild.cloneNode(true);
    const id = `tweak-${tweak.id}`;
    const name = row.querySelector(".tweak-name");
    const description = row.querySelector(".tweak-description");
    const toggle = row.querySelector(".toggle");

    name.textContent = tweak.name;
    name.htmlFor = id;
    description.textContent = tweak.description;
    description.id = `${id}-description`;
    toggle.id = id;
    toggle.setAttribute("aria-describedby", description.id);
    setToggle(toggle, settings[tweak.id] !== false);

    toggle.addEventListener("click", () => {
      const on = toggle.getAttribute("aria-checked") !== "true";
      setToggle(toggle, on);
      chrome.storage.sync.set({ [tweak.id]: on });
    });

    for (const option of tweak.options ?? []) {
      row.querySelector(".tweak-options").append(buildOption(option, settings[option.id]));
    }

    list.append(row);
  }
});
