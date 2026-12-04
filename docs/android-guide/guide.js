(() => {
  const dialog = document.getElementById("image-dialog");
  if (typeof dialog.showModal !== "function") return;
  const picture = dialog.querySelector(".dialog-picture");
  for (const link of document.querySelectorAll(".zoom-link")) {
    link.addEventListener("click", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const screen = link.querySelector(".screen").cloneNode(true);
      screen.querySelector("img").loading = "eager";
      picture.replaceChildren(screen);
      dialog.showModal();
    });
  }
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
})();
