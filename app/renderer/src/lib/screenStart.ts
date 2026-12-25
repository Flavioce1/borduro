/** Shows a new screen from its top, and takes the keyboard and the screen reader to its title. */
export function goToScreenStart(): void {
  document.documentElement.scrollTop = 0;
  const title = [...document.querySelectorAll<HTMLElement>("main h1")].find((h1) => !h1.closest("[hidden]"));
  title?.focus({ preventScroll: true });
}
