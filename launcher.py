try:
    import xfoilrun       # XFOIL-Anbindung fuer die Profilpolaren (/__xfoil__)
except Exception:
    xfoilrun = None
import sys, os, json, glob, http.server, socketserver, threading, webbrowser, datetime, ctypes, urllib.parse, subprocess

# --- Ablaufdatum: App funktioniert nach diesem Datum nicht mehr ---
# None = kein Ablaufdatum. Fuer die freie Fassung IMMER None: eine GPL-Fassung
# darf sich nicht selbst abschalten. Das Feld stammt aus der Zeit der befristeten
# Testversionen und bleibt nur bestehen, weil das Build-Tool es setzen kann.
EXPIRY = None

HTML_NAME = "AI Foam Cut.html"
SETTINGS_NAME = "hotwing-settings.json"   # Standard-Dateiname (gleich wie manueller Export in der App)
LAST_CHOICE_FILE = ".hotwing-last-settings.txt"   # merkt sich die zuletzt gewaehlte Datei (nur Vorauswahl)

# --- Sprache der Startfenster ---
# Die Sprache wird in der App umgestellt und landet in der Einstellungsdatei
# (prefs["hotwire-lang"]). Die Startfenster erscheinen VOR der App und lesen
# sie deshalb aus der zuletzt gewaehlten Einstellungsdatei.
LANG = "de"
EN = {
    "Welche Maschine / Einstellungsdatei soll geladen werden?":
        "Which machine / settings file should be loaded?",
    "Neue Maschine": "New machine",
    "Name der neuen Maschine / Einstellungsdatei:": "Name of the new machine / settings file:",
    "Einstellungsdatei waehlen": "Choose settings file",
    "JSON-Einstellungen": "JSON settings",
    "Laden": "Load",
    "Neue Maschine...": "New machine...",
    "Durchsuchen...": "Browse...",
    "  (neu)": "  (new)",
    "Diese Testversion von AI Foam Cut ist am %s abgelaufen.\n"
    "Bitte eine neue Version anfordern.":
        "This test version of AI Foam Cut expired on %s.\n"
        "Please request a new version.",
    "AI Foam Cut - Testversion abgelaufen": "AI Foam Cut - test version expired",
    "Diese Testversion ist gueltig bis %s.\n\n": "This test version is valid until %s.\n\n",
    "AI Foam Cut laeuft jetzt im Browser.\n\n": "AI Foam Cut is now running in the browser.\n\n",
    "Aktive Einstellungsdatei:\n%s\n\n"
    "Zum Beenden auf OK klicken (schliesst den lokalen Server).":
        "Active settings file:\n%s\n\n"
        "Click OK to quit (closes the local server).",
    "\n\nHINWEIS: Es laeuft bereits eine andere AI-Foam-Cut-Instanz "
    "(evtl. eine aeltere Version). Bitte diese ueber ihr Fenster mit OK "
    "beenden, sonst fehlen dort neue Funktionen und die Liste "
    "'Zuletzt geladen' ist in dieser Instanz leer.\n":
        "\n\nNOTE: Another AI Foam Cut instance is already running "
        "(possibly an older version). Please close it with OK in its window, "
        "otherwise new functions are missing there and the list "
        "'Recently loaded' is empty in this instance.\n",
}

def T(s):
    return EN.get(s, s) if LANG == "en" else s

def lang_of(path):
    """Sprache aus einer Einstellungsdatei, None wenn nicht lesbar/nicht gesetzt."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            v = (json.load(f).get("prefs") or {}).get("hotwire-lang")
        return v if v in ("de", "en") else None
    except Exception:
        return None

def detect_lang(folder):
    """Zuletzt gewaehlte Einstellungsdatei, sonst Standarddatei, sonst die erste
    Einstellungsdatei mit gesetzter Sprache; ohne Treffer Deutsch."""
    cands = []
    try:
        with open(os.path.join(folder, LAST_CHOICE_FILE), "r", encoding="utf-8") as f:
            cands.append(f.read().strip())
    except Exception:
        pass
    cands.append(os.path.join(folder, SETTINGS_NAME))
    cands += sorted(glob.glob(os.path.join(folder, "hotwing-settings*.json")))
    for p in cands:
        v = lang_of(p)
        if v:
            return v
    return "de"

def base_dir():
    # Verzeichnis der gebundelten App-Dateien (PyInstaller onefile -> temp-Ordner _MEIPASS)
    return getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))

def exe_dir():
    # Echter Ordner, in dem die .exe (bzw. das Skript) liegt
    if getattr(sys, "frozen", False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))

def msgbox(text, title):
    """Meldung, die WARTET, bis sie weggeklickt ist - main() beendet danach den
    Server. Unter Windows das Systemfenster, unter Linux/macOS ein tkinter-
    Fenster; ohne beides blockiert die Konsole (Strg+C beendet)."""
    if os.name == "nt":
        try:
            ctypes.windll.user32.MessageBoxW(0, text, title, 0x10)
            return
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import messagebox
        root = tk.Tk()
        root.withdraw()
        messagebox.showinfo(title, text, parent=root)
        root.destroy()
        return
    except Exception:
        pass
    print(text)
    try:
        input("[Eingabetaste beendet] ")
    except (EOFError, RuntimeError, OSError):
        # Keine Konsole (grafisch gestartet): bis zum Beenden des Prozesses warten.
        threading.Event().wait()
    except KeyboardInterrupt:
        pass


_save_lock = threading.Lock()

def ask_save_path(name):
    """Systemeigener Speichern-Dialog (tkinter = Windows-Standarddialog).
    Leerer String = abgebrochen."""
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    ext = os.path.splitext(name)[1]
    types = [(ext.upper().lstrip(".") + " (*" + ext + ")", "*" + ext)] if ext else []
    try:
        return filedialog.asksaveasfilename(parent=root, initialfile=name,
                                            defaultextension=ext,
                                            filetypes=types + [("*.*", "*.*")]) or ""
    finally:
        root.destroy()

_saved_paths = set()   # in dieser Sitzung im Dialog gewaehlte Pfade (Strg+S ohne Dialog)

def native_save(name, data, again=None):
    """Rueckfall fuer den Datei-Export (/__savefile__): der Browser schreibt ueber
    eine .crswap-Zwischendatei und benennt sie danach um - auf NAS/SMB-Freigaben
    scheitert das oft. Hier waehlt der Nutzer den Ort im Systemdialog und Python
    schreibt die Datei direkt. again = schon einmal gewaehlter Pfad (nur solche
    aus _saved_paths, sonst koennte die Seite beliebige Dateien schreiben)."""
    name = os.path.basename(name or "datei.txt")
    with _save_lock:   # immer nur ein Dialog
        path = os.path.normpath(again) if again else ""
        if path and path not in _saved_paths:
            path = ""
        if not path:
            try:
                path = ask_save_path(name)
            except Exception as e:
                return {"ok": False, "error": "Dialog: %s" % e}
            if not path:
                return {"ok": False, "cancel": True}
            path = os.path.normpath(path)
        try:
            with open(path, "wb") as f:
                f.write(data)
            if len(data) and os.path.getsize(path) != len(data):
                return {"ok": False, "error": "Groesse stimmt nicht", "path": path}
            _saved_paths.add(path)
            return {"ok": True, "path": path, "name": os.path.basename(path)}
        except Exception as e:
            return {"ok": False, "error": str(e), "path": path}

def _chrome_path():
    """Pfad zur Chrome-Executable suchen (Windows/macOS/Linux)."""
    import shutil
    for name in ("chrome", "google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(name)
        if p:
            return p
    candidates = []
    if os.name == "nt":
        for base in (os.environ.get("PROGRAMFILES"), os.environ.get("PROGRAMFILES(X86)"),
                     os.environ.get("LOCALAPPDATA")):
            if base:
                candidates.append(os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"))
    elif sys.platform == "darwin":
        candidates.append("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    else:
        candidates += ["/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return None

def open_browser(url):
    """Browser oeffnen. Unter Linux setzt PyInstaller LD_LIBRARY_PATH auf die
    eigenen Bibliotheken - ein Browser, der das erbt, stuerzt ab oder startet
    nicht. Fuer den Aufruf die urspruengliche Umgebung wiederherstellen."""
    if sys.platform.startswith("linux") and getattr(sys, "frozen", False):
        orig = os.environ.get("LD_LIBRARY_PATH_ORIG")
        if orig is not None:
            os.environ["LD_LIBRARY_PATH"] = orig
        else:
            os.environ.pop("LD_LIBRARY_PATH", None)
    chrome = _chrome_path()
    if chrome:
        try:
            subprocess.Popen([chrome, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except Exception:
            pass
    webbrowser.open(url)

def check_expiry():
    if EXPIRY is None:
        return
    today = datetime.date.today()
    if today > EXPIRY:
        msgbox(
            T("Diese Testversion von AI Foam Cut ist am %s abgelaufen.\n"
              "Bitte eine neue Version anfordern.") % EXPIRY.strftime("%d.%m.%Y"),
            T("AI Foam Cut - Testversion abgelaufen"),
        )
        sys.exit(0)

def _label_for(path):
    base = os.path.basename(path)
    if base == SETTINGS_NAME:
        name = "Standard"
    else:
        name = base
        if name.lower().startswith("hotwing-settings-"):
            name = name[len("hotwing-settings-"):]
        if name.lower().endswith(".json"):
            name = name[:-5]
    if not os.path.isfile(path):
        name += T("  (neu)")
    return name

def choose_settings_file(folder):
    """Zeigt beim Start eine Auswahl der vorhandenen Einstellungsdateien im
    exe-Ordner (praktisch, wenn mehrere Maschinen an einem PC betrieben
    werden - jede Maschine kann ihre eigene Einstellungsdatei haben)."""
    pattern = os.path.join(folder, "hotwing-settings*.json")
    files = sorted(glob.glob(pattern))
    default_path = os.path.join(folder, SETTINGS_NAME)
    if default_path not in files:
        files.insert(0, default_path)

    last_path = None
    try:
        with open(os.path.join(folder, LAST_CHOICE_FILE), "r", encoding="utf-8") as f:
            last_path = f.read().strip()
    except Exception:
        pass

    try:
        import tkinter as tk
        from tkinter import simpledialog, filedialog
    except Exception:
        # Falls tkinter nicht verfuegbar ist: einfach Standarddatei nehmen.
        return default_path

    result = {"path": None}
    try:
        root = tk.Tk()
    except Exception:
        # Kein Bildschirm (Linux ohne grafische Sitzung): Standarddatei nehmen.
        return default_path
    root.title("AI Foam Cut")
    root.attributes("-topmost", True)
    root.resizable(False, False)

    tk.Label(root, text=T("Welche Maschine / Einstellungsdatei soll geladen werden?"),
             padx=12, pady=10).pack()

    lb = tk.Listbox(root, width=46, height=8, exportselection=False)
    for p in files:
        lb.insert(tk.END, _label_for(p))
    preselect = files.index(last_path) if (last_path in files) else 0
    lb.selection_set(preselect)
    lb.see(preselect)
    lb.pack(padx=12, pady=4)

    def do_load():
        sel = lb.curselection()
        result["path"] = files[sel[0]] if sel else default_path
        root.destroy()

    def do_new():
        name = simpledialog.askstring(
            T("Neue Maschine"), T("Name der neuen Maschine / Einstellungsdatei:"), parent=root)
        if name:
            safe = "".join(c for c in name.strip() if c.isalnum() or c in (" ", "-", "_")).strip()
            if safe:
                p = os.path.join(folder, "hotwing-settings-%s.json" % safe)
                if p not in files:
                    files.append(p)
                    lb.insert(tk.END, _label_for(p))
                idx = files.index(p)
                lb.selection_clear(0, tk.END)
                lb.selection_set(idx)
                lb.see(idx)

    def do_browse():
        p = filedialog.askopenfilename(
            parent=root, title=T("Einstellungsdatei waehlen"),
            filetypes=[(T("JSON-Einstellungen"), "*.json")], initialdir=folder)
        if p:
            result["path"] = p
            root.destroy()

    def do_cancel():
        result["path"] = default_path
        root.destroy()

    btns = tk.Frame(root)
    btns.pack(pady=10)
    tk.Button(btns, text=T("Laden"), width=12, command=do_load).grid(row=0, column=0, padx=4)
    tk.Button(btns, text=T("Neue Maschine..."), width=15, command=do_new).grid(row=0, column=1, padx=4)
    tk.Button(btns, text=T("Durchsuchen..."), width=13, command=do_browse).grid(row=0, column=2, padx=4)

    lb.bind("<Double-Button-1>", lambda e: do_load())
    root.protocol("WM_DELETE_WINDOW", do_cancel)
    root.eval('tk::PlaceWindow . center')
    root.mainloop()

    chosen = result["path"] or default_path
    try:
        with open(os.path.join(folder, LAST_CHOICE_FILE), "w", encoding="utf-8") as f:
            f.write(chosen)
    except Exception:
        pass
    return chosen

def main():
    global LANG
    LANG = detect_lang(exe_dir())
    check_expiry()
    root = base_dir()
    os.chdir(root)

    settings_file = choose_settings_file(exe_dir())
    # Ab hier gilt die Sprache der gewaehlten Maschine (Schlussmeldung).
    LANG = lang_of(settings_file) or LANG
    # Profildatenbank (foildb.js): eine Datei fuer alle Einstellungsdateien/Maschinen.
    foildb_file = os.path.join(exe_dir(), "hotwing-profile.json")

    class Handler(http.server.SimpleHTTPRequestHandler):
        # HTTP/1.1 mit Keep-Alive: der Browser laedt HTML + viele JS-Dateien
        # parallel; ohne Keep-Alive brechen einzelne Anfragen ab
        # (ERR_CONNECTION_RESET) und die App startet unvollstaendig.
        protocol_version = "HTTP/1.1"

        # Feste MIME-Tabelle. SimpleHTTPRequestHandler fragt sonst ueber
        # mimetypes die Windows-Registry (HKCR\.html), und steht dort etwas
        # Falsches - manche Programme tragen text/plain ein -, kommt die
        # Startseite als Quelltext-Wand im Browser an statt als Oberflaeche.
        extensions_map = {
            ".html": "text/html; charset=utf-8",
            ".htm": "text/html; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".gif": "image/gif",
            ".ico": "image/x-icon",
            ".woff": "font/woff",
            ".woff2": "font/woff2",
            ".dat": "text/plain; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
            "": "application/octet-stream",
        }

        def log_message(self, *a):
            pass

        def end_headers(self):
            # Kein Caching: sonst liefert der Browser bei gleichem festen Port
            # alte, zwischengespeicherte Dateien einer frueheren exe-Version aus
            # (z.B. HTML ohne sweeprot.js -> Werkstueck-Drehung fehlt).
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
            self.send_header("X-Content-Type-Options", "nosniff")
            super().end_headers()

        def _send_json_bytes(self, data, status=200):
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
            if path == "/__machine__":
                # Name der beim Start gewaehlten Maschine (Kopfzeile der App).
                name = _label_for(settings_file).replace(T("  (neu)"), "")
                self._send_json_bytes(json.dumps({"name": name}).encode("utf-8"))
                return
            if path == "/__settings__":
                if os.path.isfile(settings_file):
                    try:
                        with open(settings_file, "rb") as f:
                            data = f.read()
                        self._send_json_bytes(data)
                    except Exception:
                        self._send_json_bytes(b"", status=404)
                else:
                    self._send_json_bytes(b"", status=404)
                return
            if path == "/__savefile__":
                self._send_json_bytes(b'{"avail":true}')   # zweiter Schreibweg vorhanden
                return
            if path == "/__xfoil__":
                if not xfoilrun:
                    self._send_json_bytes(b'{"ok":false}')
                    return
                q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                self._send_json_bytes(xfoilrun.info([exe_dir(), base_dir()], q.get("exe", [None])[0]))
                return
            if path == "/__foildb__":
                try:
                    with open(foildb_file, "rb") as f:
                        self._send_json_bytes(f.read())
                except Exception:
                    self._send_json_bytes(b"", status=404)
                return
            return super().do_GET()

        def do_POST(self):
            path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
            if path == "/__settings__":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    data = self.rfile.read(length)
                    with open(settings_file, "wb") as f:
                        f.write(data)
                    self._send_json_bytes(b'{"ok":true}')
                except Exception:
                    self._send_json_bytes(b'{"ok":false}', status=500)
                return
            if path == "/__savefile__":
                length = int(self.headers.get("Content-Length", "0"))
                data = self.rfile.read(length)
                # Nur aus der eigenen Seite (fremde Webseiten duerfen keinen Dialog oeffnen).
                origin = (self.headers.get("Origin") or "").split("://")[-1].rstrip("/")
                if origin and origin != self.headers.get("Host", ""):
                    self._send_json_bytes(b'{"ok":false}', status=403)
                    return
                q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                r = native_save(q.get("name", [""])[0], data, q.get("path", [None])[0])
                self._send_json_bytes(json.dumps(r).encode("utf-8"))
                return
            if path == "/__xfoil__":
                length = int(self.headers.get("Content-Length", "0"))
                data = self.rfile.read(length)
                if not xfoilrun or not xfoilrun.same_origin(self.headers):
                    self._send_json_bytes(b'{"ok":false}')
                    return
                self._send_json_bytes(xfoilrun.handle(data, [exe_dir(), base_dir()]))
                return
            if path == "/__foildb__":
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    data = self.rfile.read(length)
                    with open(foildb_file, "wb") as f:
                        f.write(data)
                    self._send_json_bytes(b'{"ok":true}')
                except Exception:
                    self._send_json_bytes(b'{"ok":false}', status=500)
                return
            self.send_error(404)

    # Threaded-Server: der Browser oeffnet mehrere Verbindungen gleichzeitig
    # (HTML + viele JS-Dateien + /__settings__). Ein single-threaded Server
    # bricht diese parallelen Anfragen ab (ERR_CONNECTION_RESET) -> Einstellungen
    # werden nicht geladen/gespeichert. ThreadingTCPServer behebt das.
    class ThreadingHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
        daemon_threads = True
        # KEIN SO_REUSEADDR: unter Windows erlaubt es, denselben Port zu binden,
        # obwohl schon eine andere (aeltere) exe darauf horcht. Dann bekommt der
        # Browser die Seite der ALTEN Instanz und neue Funktionen "fehlen".
        # Ohne Reuse schlaegt bind() fehl -> sauberer Fallback auf freien Port.
        # (TIME_WAIT-Verbindungen blockieren das Binden unter Windows nicht.)
        allow_reuse_address = False

    # FESTER Port: unbedingt noetig, damit port-gebundene Browser-Daten erhalten
    # bleiben - "Zuletzt geladen" (localStorage-Liste + Datei-Handles in IndexedDB)
    # und die gemerkten Speicher-/Ladeordner. Bei wechselndem Port waeren die bei
    # jedem Start leer. Gegen alten Browser-Cache (z.B. HTML ohne neue Funktionen)
    # wirken die 'no-store'-Header (end_headers) plus der Zeitstempel in der URL.
    PREFERRED_PORT = 58743
    port_hint = ""
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", PREFERRED_PORT), Handler)
    except OSError:
        # Port belegt (andere Instanz laeuft schon) -> Fallback auf freien Port.
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port_hint = T("\n\nHINWEIS: Es laeuft bereits eine andere AI-Foam-Cut-Instanz "
                      "(evtl. eine aeltere Version). Bitte diese ueber ihr Fenster mit OK "
                      "beenden, sonst fehlen dort neue Funktionen und die Liste "
                      "'Zuletzt geladen' ist in dieser Instanz leer.\n")
    port = httpd.server_address[1]
    # Eindeutiger Zeitstempel in der URL erzwingt beim Start eine frische Seite,
    # falls der Browser noch eine alte Version (z.B. ohne sweeprot.js/Rotation)
    # vom selben festen Port gecacht hat. localStorage bleibt erhalten, da der
    # Speicher an den Port gebunden ist, nicht an die Query.
    import time as _t
    url = "http://127.0.0.1:%d/AI%%20Foam%%20Cut.html?_=%d" % (port, int(_t.time()))

    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    open_browser(url)

    # Ohne Ablaufdatum (EXPIRY = None) kein Hinweis auf die Gueltigkeit -
    # vorher stuerzte hier jede Ausgabe ohne Ablaufdatum ab.
    gueltig = (T("Diese Testversion ist gueltig bis %s.\n\n") % EXPIRY.strftime("%d.%m.%Y")
               if EXPIRY is not None else "")
    msgbox(
        T("AI Foam Cut laeuft jetzt im Browser.\n\n")
        + gueltig +
        T("Aktive Einstellungsdatei:\n%s\n\n"
          "Zum Beenden auf OK klicken (schliesst den lokalen Server).")
        % (settings_file,) + port_hint,
        "AI Foam Cut",
    )
    httpd.shutdown()

if __name__ == "__main__":
    main()
