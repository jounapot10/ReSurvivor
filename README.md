# PSX Local Station – optimalizovaná verze pro PC i chytrou TV

## Nové knihovní funkce
- **Hledání a filtry:** název/soubor, typ obrazu, region a komprimace (`CHD` / nekomprimované).
- **Oblíbené a naposledy hrané:** Infinity knihovna nyní používá stejné `localStorage` klíče jako hlavní aplikace.
- **Karta s obalem:** obaly se načítají ze složky `games/` a na kartě je dostupné rychlé přidání do oblíbených.
- **Visitor diagnostika:** server při `GET /` zapíše UTC čas, IP, zdroj (`localhost` / `lan` / `public`), User-Agent a X-Forwarded-For IP. IP sama o sobě neidentifikuje konkrétního člověka.
- **Počty spuštění:** TV Infinity karta zobrazí počet spuštění každé hry. `POST /api/game-play` zvýší počet, `GET /api/game-stats` vrátí počty. Pokud je nastaven `DATABASE_URL` a psycopg2 je dostupné, použije se PostgreSQL; jinak `game_stats.json`. Na Render free filesystem se JSON při restartu/redeployi smaže.

## Upload jednoho CHD přes Git LFS
1. Spusť **`upload_chd_to_lfs.bat`**.
2. Zadej název souboru, např. `Silent Hill (Europe) (En,Fr,De,Es,It).chd`.
3. Soubor musí být ve složce `games\`.
4. Batch ověří Git LFS tracking, vytvoří commit, uploadne LFS objekt a pushne aktuální branch na `origin`.

Pokud soubor už je v posledním commitu stejný, batch oznámí, že není co uploadovat.

## Upload aktualizovaných programových souborů
1. Spusť **`upload_updates_to_github.bat`**.
2. Zadej commit message.
3. Batch stageuje všechny změny programových souborů, ale automaticky vynechá `games/*.chd`, `debug.txt`, `games/.gitattributes` a `__pycache__`.
4. Vytvoří commit a pushne aktuální branch na `origin`.

Pokud remote obsahuje novější commit, batch provede `fetch` + `rebase` a znovu pushne. Konflikty musíš vyřešit ručně.

## Co bylo opraveno a vylepšeno

### 1. Chyby opravené v konfiguraci a kódu
- **`config.js`**: odstraněny 3 duplicitní řádky `biosUrl` a opravena velikost písmen (`bios/scph5502.bin` přesně podle souboru na disku – důležité i mimo Windows).
- **Automatický výběr BIOSu podle regionu**: evropské hry (`Europe` / `PAL`, např. oba tvoje tituly) automaticky používají `bios/scph5502.bin`, americké hry `scph5501.bin` / `SCPH1001.BIN`. K dispozici je i ruční přepínač v panelu **Systém**.
- **Unikátní `EJS_gameID` pro každou hru**: dříve měly všechny hry natvrdo `EJS_gameID = 1`, takže se navzájem přepisovaly savy i Save States. Nyní má každá hra vlastní stabilní ID.
- **Žádné duplicitní položky v knihovně**: `/api/games` automaticky skrývá soubory `.bin`, které patří k existujícímu `.cue`, a ukazuje velikost, region a varování pro TV.
- **Automatická síťová adresa (`0.0.0.0`)**: `server.py` už nemá natvrdo jen `192.168.1.61`. Funguje zároveň na `http://127.0.0.1:8000/` i na aktuální LAN IP pro TV (přesnou adresu vypíše po spuštění i přímo v rozhraní).
- **HTTP Range (`206 Partial Content`) + `ETag`**: rychlejší a spolehlivější načítání velkých souborů her i po síti.
- **Streamovaný upload v `/api/upload`**: nahrávání velkých her už nečte až 2 GB do RAM Pythonu, ale ukládá je po částech přímo na disk.
- **Bezpečné kódování URL** (`encodeURIComponent`) a rychlé ověření BIOSu přes `HEAD` (BIOS se už nestahuje dvakrát).

### 2. Proč se na TV Resident Evil zasekl na „Extracting files“ a Toy Story se sekal?
Obě tvoje hry jsou **100% platné** Mode2/2352 PS1 obrazy (`Resident Evil`: ~406 MB, `Toy Story Racer`: ~247 MB). Na PC běží dobře, ale na chytré TV narážejí na dva limity:

1. **Paměť RAM a IndexedDB cache (`Extracting files`)**:
   - EmulatorJS po stažení `.bin` souboru drží v paměti několik kopií dat zároveň (stažení + kontrola komprese / „Extracting files“ + zápis do IndexedDB cache + virtuální FS emulátoru).
   - U **Resident Evil (406 MB)** tak špičková spotřeba vyskočí zhruba na **1,2–1,7 GB RAM**, což prohlížeč v TV nepobere a zasekne se.
   - **Řešení v aplikaci:** v režimu **nízké paměti / TV** (a automaticky u her nad 200 MB) se nyní vypíná IndexedDB RAM cache (`EJS_cacheConfig = { enabled: false }` a `EJS_CacheLimit = 0`), vypínají se shadery (`shader: "disabled"`) a přidán je časovač (90 s), který při zaseknutí nabídne bezpečný návrat nebo přepnutí.
2. **Výkon CPU/GPU na TV (`Toy Story` se seká)**:
   - Prohlížeč v chytré TV má výrazně slabší CPU/GPU než PC a nadto přes LAN `http://` **nefunguje `SharedArrayBuffer` / více vláken** (vyžaduje `https://` nebo `localhost`).
   - **Řešení v aplikaci:**
     - **TV režim** (`?tv=1` nebo tlačítko **TV režim**) vypne náročné gradienty a stíny, zvětší dlaždice pro dálkový ovladač (šipky + OK) a po spuštění hry schová okolní panely.
     - Výchozí jádro je rychlé **PCSX-ReARMed** (`psx`).
     - Pro maximální snížení nároků na RAM doporučujeme převést `.bin/.cue` do **`.chd`**!

### 3. Jak spustit na PC a na televizi
1. Na PC spusť **`START.bat`** (Windows) nebo **`./START.sh`** (macOS/Linux).
2. V okně serveru (nebo v panelu **Spuštění na televizi**) uvidíš adresu pro TV, např.:
   `http://192.168.1.61:8000/?tv=1`
3. Tuto adresu otevři v prohlížeči na chytré TV (PC i TV musí být ve stejné domácí síti Wi-Fi/LAN).
4. Na TV ovladači můžeš mezi kartami her přepínat šipkami a potvrdit tlačítkem **OK / Enter**.

> **Tip pro Windows Firewall:** Pokud se stránka na TV vůbec nenačte, povol ve Windows Firewallu příchozí TCP spojení na portu `8000` (pro Python).

### 4. Největší zrychlení pro TV: převod `.BIN/.CUE` → `.CHD`
Soubory `.chd` jsou bezztrátově komprimované a zmenší hry zhruba na polovinu:
- `Resident Evil - Survivor (Europe)` (~406 MB → cca 180–240 MB)
- `Disney-Pixar Toy Story Racer (Europe)` (~247 MB → cca 120–160 MB)

Postup:
1. Stáhni `chdman.exe` z oficiálního balíčku MAME (`https://www.mamedev.org/release.html`).
2. Vlož `chdman.exe` do této složky (vedle `convert_to_chd.bat`).
3. Spusť **`convert_to_chd.bat`**.
4. Obnov stránku knihovny – nové `.chd` hry budou označené štítkem **TV ready**.

*(Poznámka: po ověření, že `.chd` na TV funguje, můžeš původní `.bin/.cue` přesunout ze složky `games/` do zálohy.)*

### 5. Pokud TV stále nezvládne Resident Evil přímo v prohlížeči
Starší Smart TV (LG webOS / Samsung Tizen s malou RAM) mívají tvrdý limit paměti na jednu záložku prohlížeče kolem 512–1024 MB. Pokud hra ani po převodu do `.chd` a zapnutí režimu nízké paměti nepoběží plynule, je spolehlivější pustit ji:
- na PC a obraz poslat na TV přes HDMI / bezdrátové zrcadlení,
- nebo přes nativní aplikaci RetroArch na Android TV / Google TV / Xboxu / mini PC (emulátor pak nemá limity webového prohlížeče).

## Podporované formáty
`.chd` (doporučeno pro TV), `.pbp`, `.cue` + `.bin`, `.iso`, `.img`, `.m3u` (vícediskové hry). Archivy `.zip` / `.7z` je nutné před spuštěním rozbalit.
