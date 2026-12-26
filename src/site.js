const button = document.querySelector("[data-copy]");
const source = document.querySelector("#source");

if (button && source) {
  const idle = button.textContent;
  button.addEventListener("click", async () => {
    const text = JSON.parse(source.textContent);
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.append(area);
      area.focus();
      area.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      area.remove();
    }
    button.textContent = copied ? "Copied" : "Copy failed";
    button.classList.toggle("is-copied", copied);
    window.setTimeout(() => {
      button.textContent = idle;
      button.classList.remove("is-copied");
    }, 1600);
  });
}
