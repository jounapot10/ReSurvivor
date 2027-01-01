/* Základní nastavení PSX Local Station.
 * BIOSy se načítají z lokální složky bios/ a vybírají se automaticky podle regionu hry.
 * Názvy souborů musí přesně odpovídat velikosti písmen na disku (důležité pro Linux/macOS).
 */
window.PSX_CONFIG = {
  gameUrl: "",
  gameName: "",
  // Výchozí BIOS (použije se, pokud je vypnutý automatický výběr podle regionu)
  biosUrl: "bios/scph5502.bin",
  // Mapování BIOSů podle regionu hry (přesná velikost písmen jako ve složce bios/)
  biosByRegion: {
    Europe: "bios/scph5502.bin",
    USA: "bios/scph5501.bin",
    Japan: "bios/scph5500.bin"
  },
  // Automaticky zvolit BIOS podle regionu spouštěné hry
  autoSelectBios: true,
  // Jazyk nabídky EmulatorJS (české rozhraní aplikace zůstává vždy)
  language: "en-US",
  // Výchozí emulační jádro: "psx" = PCSX-ReARMed (nejrychlejší a doporučené pro TV)
  preferredCore: "psx",
  // Více vláken (vyžaduje server.py --threads a Secure Context localhost/HTTPS; přes LAN HTTP nefunguje)
  threads: false,
  forceLegacyCores: false,
  // Režim nízké paměti pro Smart TV (vypne ukládání obřích 250–450 MB ROM do IndexedDB, vypne shadery)
  tvLowMemoryAuto: true,
  // Výchozí hlasitost (0.0 až 1.0)
  volume: 0.85,
  // Časovač (v sekundách), po kterém se zobrazí nápověda při zaseknutém načítání
  loadWatchdogSeconds: 90,
  // PS1 Boot sequence settings
  bootSequence: {
    enabled: true,
    logoPath: "ps1-logo.png",
    displayTime: 2000, // milliseconds
    showSystemMenu: true
  }
};