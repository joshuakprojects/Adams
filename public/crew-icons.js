/* Line icons for the snow crews (used by the phone Snow Call, the desktop Snow call tab and the history).
   24×24, drawn in the current text colour. CREW_ICON(k, size) → an inline <svg>. */
(() => {
  const P = {
    // Plow truck: dump body, cab, a big angled blade in front.
    plow: '<path d="M2.5 7.5h8v7h-8z"/><path d="M10.5 9.5h4l2.2 3v2h-6.2"/><path d="M12 9.5v2.8h3.6"/><path d="M16.7 13.4h1.5"/><path d="M18.4 7.8l2.6-.8c.9 3.2.9 7 0 10.2l-2.6-.8c.6-2.8.6-5.8 0-8.6z" fill="currentColor"/><circle cx="5.5" cy="16.5" r="1.7"/><circle cx="13.5" cy="16.5" r="1.7"/>',
    // Back-up plow: a pickup with a plow.
    backup: '<path d="M2.5 11h7v3.5h-7z"/><path d="M9.5 14.5V8.5h3.8l2.4 3v3"/><path d="M11 8.5v3h4.2"/><path d="M15.7 13h1.6"/><path d="M17.6 9.2l2.3-.7c.8 2.7.8 5.8 0 8.4l-2.3-.7c.5-2.3.5-4.7 0-7z" fill="currentColor"/><circle cx="5.2" cy="16.4" r="1.6"/><circle cx="13" cy="16.4" r="1.6"/>',
    // Sander: a truck spreading salt from the back.
    sander: '<path d="M7 7.5h8v7H7z"/><path d="M15 9.5h3.4l2.4 3v2H15"/><path d="M16.4 9.5v2.8h3.3"/><circle cx="9.8" cy="16.5" r="1.7"/><circle cx="17.4" cy="16.5" r="1.7"/><path d="M7 12.8H5.6v1.8"/><circle cx="4.4" cy="17" r=".55" fill="currentColor"/><circle cx="2.6" cy="18.6" r=".55" fill="currentColor"/><circle cx="5" cy="19.6" r=".55" fill="currentColor"/><circle cx="3.2" cy="21.2" r=".55" fill="currentColor"/><circle cx="1.4" cy="16.4" r=".55" fill="currentColor"/>',
    // Shoveller: a snow shovel.
    shovel: '<path d="M9 2.5h6"/><path d="M10 2.5v3.2h4V2.5"/><path d="M12 5.7v7.3"/><path d="M6.2 13h11.6l-1.4 8.2H7.6z"/><path d="M9 16.2h6"/>',
  };
  window.CREW_ICON = (k, size = 22) => `<svg class="crew-ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[k] || P.shovel}</svg>`;
})();
