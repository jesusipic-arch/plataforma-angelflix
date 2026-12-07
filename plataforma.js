(() => {
  const groups = [
    { id: "grupo-1", number: "01", specialty: "1 Computacion", shortSpecialty: "1 Computacion" },
    { id: "grupo-2", number: "02", specialty: "1 Ejecutivo Bilingüe", shortSpecialty: "1 Ejecutivo Bilingüe" },
    { id: "grupo-3", number: "03", specialty: "3 Computacion", shortSpecialty: "3 Computacion" },
    { id: "grupo-4", number: "04", specialty: "3 Ejecutivo Bilingüe", shortSpecialty: "3 Ejecutivo Bilingüe" },
    { id: "grupo-5", number: "05", specialty: "5 Computacion", shortSpecialty: "5 Computacion" },
    { id: "grupo-6", number: "06", specialty: "5 Ejecutivo BIlingüe", shortSpecialty: "5 Ejecutivo BIlingüe" }
  ];

  const activeGroup = groups.find((group) => group.id === document.body.dataset.group);
  const producerKeyStorage = "angelflix-producer-key";
  const roleStorage = "angelflix-role";
  document.querySelector("#film-dialog")?.remove();
  const carousel = document.querySelector("#random-films");
  const groupRail = document.querySelector("#other-films");
  const homeGroupGrid = document.querySelector("#home-groups");
  const allGroupGrid = document.querySelector("#all-groups");
  const toast = document.querySelector("#toast");
  let films = [];
  let database;
  let toastTimer;
  let objectUrl;
  let previewUrl;
  let fileSelectionVersion = 0;
  let refreshingPosters = false;
  const savedRole = sessionStorage.getItem(roleStorage);
  let currentRole = ["guest", "producer"].includes(savedRole) ? savedRole : "";

  function showMessage(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 4000);
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("Este navegador no permite guardar cortometrajes en la biblioteca local."));
        return;
      }

      const request = indexedDB.open("angelflix-library", 2);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("films")) {
          const store = request.result.createObjectStore("films", { keyPath: "id" });
          store.createIndex("groupId", "groupId", { unique: false });
          store.createIndex("createdAt", "createdAt", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("No se pudo abrir la biblioteca local."));
      request.onblocked = () => reject(new Error("Cierra otras pestañas de Angelflix e inténtalo de nuevo."));
    });
  }

  function readFilms(db) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("films", "readonly");
      const request = transaction.objectStore("films").getAll();
      request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt));
      request.onerror = () => reject(request.error || new Error("No se pudieron leer los cortometrajes."));
      transaction.onabort = () => reject(transaction.error || new Error("No se pudo completar la lectura."));
    });
  }

  function saveFilm(db, film) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("films", "readwrite");
      transaction.objectStore("films").put(film);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("No se pudo guardar el cortometraje."));
      transaction.onabort = () => reject(transaction.error || new Error("Se canceló el guardado del cortometraje."));
    });
  }

  function updateFilmFeedback(db, id, update) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("films", "readwrite");
      const store = transaction.objectStore("films");
      const request = store.get(id);
      let updatedFilm;
      request.onsuccess = () => {
        if (!request.result) {
          transaction.abort();
          return;
        }
        updatedFilm = { ...request.result, ...update(request.result) };
        store.put(updatedFilm);
      };
      transaction.oncomplete = () => resolve(updatedFilm);
      transaction.onerror = () => reject(transaction.error || new Error("No se pudo guardar la opinión."));
      transaction.onabort = () => reject(transaction.error || new Error("No se pudo guardar la opinión."));
    });
  }

  function saveFilmPoster(db, id, metadata) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("films", "readwrite");
      const store = transaction.objectStore("films");
      const request = store.get(id);
      let updatedFilm;
      request.onsuccess = () => {
        const film = request.result;
        if (!film || film.poster) return;
        updatedFilm = {
          ...film,
          poster: metadata.poster,
          width: film.width || metadata.width,
          height: film.height || metadata.height,
          duration: film.duration || formatDuration(metadata.duration)
        };
        store.put(updatedFilm);
      };
      transaction.oncomplete = () => resolve(updatedFilm);
      transaction.onerror = () => reject(transaction.error || new Error("No se pudo guardar la miniatura."));
      transaction.onabort = () => reject(transaction.error || new Error("Se canceló el guardado de la miniatura."));
    });
  }

  function removeFilm(db, id) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("films", "readwrite");
      transaction.objectStore("films").delete(id);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("No se pudo eliminar el cortometraje."));
      transaction.onabort = () => reject(transaction.error || new Error("Se canceló la eliminación."));
    });
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    const totalSeconds = Math.round(seconds);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const remainder = totalSeconds % 60;
    return hours
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
      : `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    const units = ["B", "KB", "MB", "GB"];
    let size = bytes;
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
      size /= 1024;
      unit += 1;
    }
    return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
  }

  function readVideoMetadata(file) {
    return new Promise((resolve) => {
      const video = document.createElement("video");
      const url = URL.createObjectURL(file);
      let completed = false;
      let timeout;
      let sampleTimes = [];
      let bestFrame;
      let bestScore = -1;
      const finish = (result) => {
        if (completed) return;
        completed = true;
        window.clearTimeout(timeout);
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
        resolve(result);
      };
      const captureFrame = (sampleNext) => {
        if (!video.videoWidth || !video.videoHeight) {
          finish({ duration: video.duration, width: video.videoWidth, height: video.videoHeight, poster: "", readable: false });
          return;
        }
        try {
          const scale = Math.min(1, 640 / video.videoWidth);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("No se pudo preparar la portada.");
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          let brightness = 0;
          let brightnessSquared = 0;
          let samples = 0;
          const step = Math.max(4, Math.floor(Math.sqrt(canvas.width * canvas.height / 400)));
          for (let y = 0; y < canvas.height; y += step) {
            for (let x = 0; x < canvas.width; x += step) {
              const offset = (y * canvas.width + x) * 4;
              const luminance = (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) / 255;
              brightness += luminance;
              brightnessSquared += luminance * luminance;
              samples += 1;
            }
          }
          const average = brightness / samples;
          const contrast = Math.sqrt(Math.max(0, brightnessSquared / samples - average * average));
          const score = average * 0.6 + contrast * 1.4;
          if (score > bestScore) {
            bestScore = score;
            bestFrame = canvas;
          }
          if (sampleNext) {
            sampleNext();
            return;
          }
          finish({
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight,
            poster: bestFrame.toDataURL("image/jpeg", 0.82),
            readable: true
          });
        } catch {
          finish({ duration: video.duration, width: video.videoWidth, height: video.videoHeight, poster: "", readable: false });
        }
      };
      const sampleCurrentFrame = () => {
        sampleTimes.shift();
        captureFrame(() => {
          if (!sampleTimes.length) {
            captureFrame();
            return;
          }
          video.currentTime = sampleTimes[0];
        });
      };
      video.preload = "metadata";
      video.muted = true;
      video.onloadedmetadata = () => {
        const duration = video.duration;
        sampleTimes = Number.isFinite(duration) && duration > 0.5
          ? [0.2, 0.45, 0.7].map((fraction) => Math.min(duration - 0.1, duration * fraction))
          : [0];
        sampleTimes = [...new Set(sampleTimes)];
        video.onseeked = sampleCurrentFrame;
        try {
          video.currentTime = sampleTimes[0];
          if (sampleTimes[0] === 0 && video.readyState >= 2) sampleCurrentFrame();
        } catch {
          video.onloadeddata = () => {
            video.onloadeddata = null;
            sampleCurrentFrame();
          };
        }
      };
      video.onerror = () => finish({ duration: NaN, width: 0, height: 0, poster: "", readable: false });
      timeout = window.setTimeout(() => finish({ duration: NaN, width: 0, height: 0, poster: "", readable: false }), 15000);
      video.src = url;
    });
  }

  function getGroup(id) {
    return groups.find((group) => group.id === id);
  }

  function escapeText(value) {
    return String(value ?? "");
  }

  function createGroupMenu() {
    document.querySelectorAll("[data-group-links]").forEach((container) => {
      groups.forEach((group) => {
        const link = document.createElement("a");
        link.href = `${group.id}.html`;
        link.textContent = `Grupo ${group.number} · ${group.shortSpecialty}`;
        if (activeGroup?.id === group.id) link.setAttribute("aria-current", "page");
        container.append(link);
      });
    });
  }

  function createGroupCard(group, count) {
    const link = document.createElement("a");
    link.className = "group-card";
    link.href = `${group.id}.html`;
    link.dataset.number = group.number;
    link.style.cssText = `--poster-base:${["#30201e", "#172d37", "#252344", "#283128", "#35262d", "#3b2224"][Number(group.number) - 1]}`;
    link.innerHTML = `<span class="group-card-label">Grupo ${group.number}</span><h3></h3><p></p>`;
    link.querySelector("h3").textContent = group.specialty;
    link.querySelector("p").textContent = `${count} ${count === 1 ? "cortometraje publicado" : "cortometrajes publicados"}`;
    return link;
  }

  function renderGroupCards() {
    for (const [container, showCounts] of [[homeGroupGrid, true], [allGroupGrid, true]]) {
      if (!container) continue;
      container.replaceChildren();
      groups.forEach((group) => {
        const count = films.filter((film) => film.groupId === group.id).length;
        const card = createGroupCard(group, showCounts ? count : 0);
        container.append(card);
      });
    }
  }

  function createFilmCard(film) {
    const group = getGroup(film.groupId);
    const article = document.createElement("article");
    article.className = "film-card";
    article.innerHTML = `
      <div class="poster">
        <img class="poster-image" alt="" aria-hidden="true" hidden>
        <span class="poster-index"></span>
        <span><span class="poster-kicker"></span><span class="poster-title"></span></span>
      </div>
      <div class="film-card-copy">
        <div class="film-card-team"></div>
        <div class="film-card-specialty"></div>
        <div class="film-card-actions">
          <button class="button button-light small-button" type="button" data-film-id="${escapeText(film.id)}">Ver cortometraje</button>
          <a class="button button-outline small-button" href="${group?.id || "index"}.html">Ver grupo</a>
        </div>
      </div>`;
    const poster = article.querySelector(".poster");
    poster.style.cssText = `--poster-base:${["#30201e", "#172d37", "#252344", "#283128", "#35262d", "#3b2224"][Number(group?.number || "01") - 1]};--poster-accent:#d18b73;--poster-secondary:#64727a`;
    const posterImage = article.querySelector(".poster-image");
    if (film.poster) {
      posterImage.src = film.poster;
      posterImage.hidden = false;
      poster.classList.add("has-poster");
    }
    article.querySelector(".poster-index").textContent = group ? `GRUPO ${group.number}` : "";
    article.querySelector(".poster-kicker").textContent = group?.specialty || "Cortometraje";
    article.querySelector(".poster-title").textContent = film.title;
    article.querySelector(".film-card-team").textContent = film.team;
    article.querySelector(".film-card-specialty").textContent = `${film.genre || "Cortometraje"}${film.duration ? ` · ${film.duration}` : ""}`;
    return article;
  }

  function renderFilms() {
    if (carousel) {
      carousel.replaceChildren();
      const shuffled = [...films];
      for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
      }
      shuffled.forEach((film) => carousel.append(createFilmCard(film)));
      const empty = document.querySelector("#home-empty");
      if (empty) empty.hidden = films.length > 0;
      const tools = document.querySelector(".carousel-tools");
      if (tools) tools.hidden = films.length === 0;
      const intro = document.querySelector("#collection-description");
      if (intro) intro.textContent = films.length
        ? `${films.length} cortometraje${films.length === 1 ? "" : "s"} disponible${films.length === 1 ? "" : "s"} en la plataforma.`
        : "Aquí aparecerán los cortometrajes cuando se publiquen.";
    }

    if (groupRail) {
      const groupFilms = films.filter((film) => film.groupId === activeGroup?.id);
      groupRail.replaceChildren();
      groupFilms.forEach((film) => groupRail.append(createFilmCard(film)));
      const empty = document.querySelector("#group-empty");
      if (empty) empty.hidden = groupFilms.length > 0;
      const count = document.querySelector("#group-film-count");
      if (count) count.textContent = `${groupFilms.length} ${groupFilms.length === 1 ? "cortometraje" : "cortometrajes"}`;
      const section = document.querySelector("#group-films-section");
      if (section) section.hidden = groupFilms.length === 0;
      const intro = document.querySelector("#group-empty");
      if (intro && activeGroup) {
        const heading = intro.querySelector("h2");
        if (heading) heading.textContent = `Aún no hay cortometrajes del Grupo ${activeGroup.number}`;
      }
    }

    renderGroupCards();
  }

  async function backfillFilmPosters() {
    if (refreshingPosters || !database) return;
    refreshingPosters = true;
    try {
      for (const film of films) {
        if (film.poster || !(film.file instanceof Blob)) continue;
        try {
          const metadata = await readVideoMetadata(film.file);
          if (!metadata.poster) continue;
          const updatedFilm = await saveFilmPoster(database, film.id, metadata);
          if (!updatedFilm) continue;
          films = films.map((item) => item.id === film.id ? updatedFilm : item);
          renderFilms();
        } catch (error) {
          showMessage(error.message || `No se pudo generar la miniatura de "${film.title}".`);
        }
      }
    } finally {
      refreshingPosters = false;
    }
  }

  function prepareGroupPage() {
    if (!activeGroup) return;
    document.title = `Grupo ${activeGroup.number} · ${activeGroup.specialty} — Angelflix`;
    document.querySelector("#group-number").textContent = `GRUPO ${activeGroup.number}`;
    document.querySelector("#group-specialty").textContent = activeGroup.specialty;
    document.querySelector("#group-description").textContent = `Cartelera y publicaciones del área de ${activeGroup.specialty.toLocaleLowerCase()}.`;
    document.querySelector(".group-film-title")?.remove();
    document.querySelector(".group-meta")?.remove();
    const hero = document.querySelector(".group-hero");
    if (hero) {
      hero.style.cssText = `--poster-base:${["#30201e", "#172d37", "#252344", "#283128", "#35262d", "#3b2224"][Number(activeGroup.number) - 1]}`;
    }
    document.querySelector("#ficha")?.remove();

    const heroButtons = document.querySelector(".group-hero .hero-actions");
    if (heroButtons) {
      heroButtons.replaceChildren();
      const upload = document.createElement("button");
      upload.className = "button button-light";
      upload.type = "button";
      upload.dataset.openUpload = "";
      upload.textContent = "Publicar cortometraje";
      const explore = document.createElement("a");
      explore.className = "button button-muted";
      explore.href = "#group-films-section";
      explore.textContent = "Ver cartelera";
      heroButtons.append(upload, explore);
    }

    const section = groupRail?.closest(".team-section");
    if (!section || !groupRail) return;
    section.id = "group-films-section";
    section.hidden = true;
    section.querySelector("h2").textContent = "Cortometrajes publicados";
    const description = section.querySelector(".section-heading p");
    if (description) {
      description.id = "group-film-count";
      description.textContent = "0 cortometrajes";
    }
    const oldLink = section.querySelector(".section-aside");
    if (oldLink) {
      const upload = document.createElement("button");
      upload.className = "button button-outline small-button";
      upload.type = "button";
      upload.dataset.openUpload = "";
      upload.textContent = "Publicar corto";
      oldLink.replaceWith(upload);
    }
    let empty = document.querySelector("#group-empty");
    if (!empty) {
      empty = document.createElement("div");
      empty.className = "empty-published group-empty";
      empty.id = "group-empty";
      empty.innerHTML = `<span class="empty-mark" aria-hidden="true">+</span><div><h2></h2><p>Cuando el equipo publique un corto, aparecerá en esta cartelera.</p></div>`;
      const upload = document.createElement("button");
      upload.className = "button button-outline";
      upload.type = "button";
      upload.dataset.openUpload = "";
      upload.textContent = "Publicar cortometraje";
      empty.append(upload);
      section.after(empty);
    }
    empty.querySelector("h2").textContent = `Aún no hay cortometrajes del Grupo ${activeGroup.number}`;
  }

  function createUploadDialog() {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog-backdrop upload-dialog";
    dialog.id = "upload-dialog";
    dialog.innerHTML = `
      <form class="upload-form" id="upload-form">
        <div class="dialog-content">
          <div class="dialog-topline"><div><p class="upload-kicker">Publicación de contenido</p><h2 id="upload-title">Subir cortometraje</h2></div><button class="dialog-close" type="button" data-close-upload aria-label="Cerrar formulario">×</button></div>
          <p class="upload-note">Solo aparecerá en las carteleras después de guardar un archivo y sus datos. Se guarda en este navegador.</p>
          <label class="form-field">Archivo de video <input id="upload-file" name="file" type="file" accept="video/*,.mp4,.m4v,.webm,.ogv,.ogg,.mov,.mkv,.avi,.mpg,.mpeg" required><span class="field-help">MP4, WebM, MOV y otros formatos admitidos por el navegador.</span></label>
          <div class="upload-preview" data-upload-preview hidden><img data-cover-preview alt="Portada generada a partir del video"><div><strong data-file-name></strong><span data-file-metadata></span></div></div>
          <label class="form-field">Título del cortometraje <input name="title" maxlength="100" required placeholder="Se tomará del nombre del archivo"></label>
          <label class="form-field">Descripción <textarea name="description" rows="3" maxlength="1200" required placeholder="¿De qué trata la historia?"></textarea></label>
          <div class="form-two-columns"><label class="form-field">Grupo y especialidad <select name="groupId" required></select></label><label class="form-field">Nombre del equipo <input name="team" maxlength="100" required placeholder="Escribe el nombre de tu equipo"></label></div>
          <fieldset class="members-fieldset"><legend>Integrantes</legend><div class="member-inputs" data-member-inputs></div><button class="button button-outline small-button" type="button" data-add-member>Añadir integrante</button></fieldset>
          <div class="form-two-columns"><label class="form-field">Género <input name="genre" maxlength="60" placeholder="Ej. Drama, animación..."></label><label class="form-field">Duración detectada <input name="duration" readonly placeholder="Se detecta al cargar el video"></label></div>
          <p class="field-help" data-metadata-status role="status" aria-live="polite"></p>
          <p class="form-error" id="upload-error" role="alert" hidden></p>
          <div class="dialog-actions"><button class="button button-light" type="submit">Publicar cortometraje</button><button class="button button-outline" type="button" data-close-upload>Cancelar</button></div>
        </div>
      </form>`;
    document.body.append(dialog);
    const select = dialog.querySelector('select[name="groupId"]');
    groups.forEach((group) => {
      const option = document.createElement("option");
      option.value = group.id;
      option.textContent = `Grupo ${group.number} · ${group.specialty}`;
      select.append(option);
    });
    if (activeGroup) {
      select.value = activeGroup.id;
      select.disabled = true;
      const hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.name = "groupId";
      hidden.value = activeGroup.id;
      select.after(hidden);
    }
    return dialog;
  }

  const uploadDialog = createUploadDialog();
  const uploadForm = uploadDialog.querySelector("#upload-form");
  const memberInputs = uploadForm.querySelector("[data-member-inputs]");
  const metadataStatus = uploadForm.querySelector("[data-metadata-status]");
  let selectedVideoMetadata = null;
  let metadataPending = false;
  prepareGroupPage();

  function addMemberInput() {
    const row = document.createElement("div");
    row.className = "member-input-row";
    const memberNumber = memberInputs.children.length + 1;
    row.innerHTML = `<input name="members" maxlength="80" aria-label="Integrante ${memberNumber}" placeholder="Nombre del integrante ${memberNumber}"><button class="member-remove" type="button" aria-label="Quitar integrante ${memberNumber}">×</button>`;
    row.querySelector("button").addEventListener("click", () => {
      if (memberInputs.children.length > 1) row.remove();
      else row.querySelector("input").value = "";
    });
    memberInputs.append(row);
  }

  uploadForm.querySelector("[data-add-member]").addEventListener("click", addMemberInput);
  addMemberInput();

  uploadForm.querySelector("#upload-file").addEventListener("change", async (event) => {
    const file = event.currentTarget.files[0];
    const version = ++fileSelectionVersion;
    const preview = uploadForm.querySelector("[data-upload-preview]");
    const previewImage = uploadForm.querySelector("[data-cover-preview]");
    const titleInput = uploadForm.querySelector('input[name="title"]');
    const durationInput = uploadForm.querySelector('input[name="duration"]');
    const submit = uploadForm.querySelector('[type="submit"]');
    selectedVideoMetadata = null;
    metadataPending = false;
    durationInput.value = "";
    preview.hidden = true;
    previewImage.removeAttribute("src");
    metadataStatus.textContent = "";
    if (!file) return;

    titleInput.value = file.name.replace(/\.[^.]+$/, "");
    metadataPending = true;
    submit.disabled = true;
    metadataStatus.textContent = "Leyendo duración, dimensiones y fotograma de portada…";
    let metadata;
    try {
      metadata = await readVideoMetadata(file);
    } catch (metadataError) {
      if (version !== fileSelectionVersion) return;
      metadata = { duration: NaN, width: 0, height: 0, poster: "", readable: false };
      metadataStatus.textContent = metadataError.message || "No se pudieron leer los datos del video.";
    }
    if (version !== fileSelectionVersion || uploadForm.querySelector("#upload-file").files[0] !== file) return;
    selectedVideoMetadata = metadata;
    metadataPending = false;
    submit.disabled = false;
    durationInput.value = formatDuration(metadata.duration);
    uploadForm.querySelector("[data-file-name]").textContent = file.name;
    const facts = [formatFileSize(file.size), file.type || "Formato no identificado"];
    if (metadata.width && metadata.height) facts.push(`${metadata.width} × ${metadata.height}`);
    if (formatDuration(metadata.duration)) facts.push(formatDuration(metadata.duration));
    uploadForm.querySelector("[data-file-metadata]").textContent = facts.join(" · ");
    if (metadata.poster) {
      previewImage.src = metadata.poster;
      previewImage.hidden = false;
      preview.hidden = false;
      metadataStatus.textContent = "Portada y datos del archivo detectados automáticamente.";
    } else {
      preview.hidden = false;
      previewImage.hidden = true;
      metadataStatus.textContent = "El navegador no pudo generar la portada ni leer todos los datos de este formato. Puedes continuar; se mostrará una portada gráfica.";
    }
  });

  function createAccessDialog() {
    const dialog = document.createElement("dialog");
    dialog.className = "dialog-backdrop access-dialog";
    dialog.id = "access-dialog";
    dialog.innerHTML = `
      <div class="dialog-content">
        <div class="dialog-topline"><div><p class="upload-kicker">Acceso a Angelflix</p><h2>Iniciar sesión</h2></div><button class="dialog-close" type="button" data-close-access aria-label="Cerrar diálogo">×</button></div>
        <p class="access-note">Entra como invitado para explorar cortometrajes o como productor para publicar.</p>
        <div class="access-actions"><button class="button button-outline" type="button" data-access-guest>Entrar como invitado</button></div>
        <section class="producer-access">
          <h3>Acceso de productor</h3>
          <p class="access-note" data-key-instructions>Genera una llave para este navegador y consérvala. Cada inicio de sesión de productor la renueva.</p>
          <button class="button button-outline" type="button" data-generate-key>Generar llave de productor</button>
          <div class="generated-key" data-generated-key hidden><label class="form-field"><span data-key-label>Guarda esta llave</span><input type="text" readonly data-key-output></label><p class="field-help" data-key-message>Guárdala de forma segura; la necesitarás para iniciar sesión como productor.</p></div>
          <form class="key-form" data-key-form>
            <label class="form-field">Llave de productor<input name="producerKey" type="password" autocomplete="current-password" required placeholder="Ingresa tu llave"></label>
            <button class="button button-outline key-generator" type="button" data-generate-login-key>Generar y completar llave</button>
            <p class="form-error" data-access-error role="alert" hidden></p>
            <button class="button button-light" type="submit">Entrar como productor</button>
          </form>
        </section>
        <div class="dialog-actions access-session-actions"><button class="button button-outline" type="button" data-logout-session hidden>Cerrar sesión</button><button class="button button-light" type="button" data-continue-access hidden>Continuar</button></div>
        <p class="access-disclaimer">Modo demostración: los permisos y la llave se guardan en este navegador. Para proteger cuentas y publicaciones en internet se necesita autenticación en un servidor.</p>
      </div>`;
    document.body.append(dialog);
    const header = document.querySelector(".site-header");
    const nav = header?.querySelector(".site-nav");
    if (nav) {
      const accessButton = document.createElement("button");
      accessButton.className = "auth-button";
      accessButton.type = "button";
      accessButton.dataset.openAccess = "";
      nav.append(accessButton);
    }
    return dialog;
  }

  const accessDialog = createAccessDialog();
  const keyForm = accessDialog.querySelector("[data-key-form]");
  const accessError = accessDialog.querySelector("[data-access-error]");

  function updateAccess() {
    const isProducer = currentRole === "producer";
    document.querySelectorAll("[data-open-upload]").forEach((button) => { button.hidden = !isProducer; });
    const deleteButton = document.querySelector("#film-dialog #delete-film");
    if (deleteButton) deleteButton.hidden = !isProducer;
    const accessButton = document.querySelector("[data-open-access]");
    if (accessButton) {
      accessButton.textContent = currentRole ? `${isProducer ? "Productor" : "Invitado"} · Acceso` : "Iniciar sesión";
      accessButton.setAttribute("aria-label", currentRole ? (isProducer ? "Consultar llave de productor" : "Cerrar sesión de invitado") : "Iniciar sesión");
    }
    const closeAccessButton = accessDialog.querySelector("[data-close-access]");
    if (closeAccessButton) closeAccessButton.hidden = !currentRole;
    accessDialog.querySelector("[data-logout-session]").hidden = currentRole !== "producer";
    accessDialog.querySelector("[data-continue-access]").hidden = !currentRole;
    const homeEmptyDescription = document.querySelector("#home-empty p");
    if (homeEmptyDescription) {
      homeEmptyDescription.textContent = isProducer
        ? "Cuando un equipo publique su corto, aparecerá aquí. Puedes subir el primer cortometraje."
        : "Cuando un productor publique un corto, aparecerá aquí.";
    }
    const groupEmptyDescription = document.querySelector("#group-empty p");
    if (groupEmptyDescription) {
      groupEmptyDescription.textContent = isProducer
        ? "Cuando el equipo publique un corto, aparecerá en esta cartelera."
        : "Cuando un productor publique un corto para este grupo, aparecerá aquí.";
    }
  }

  function setRole(role) {
    currentRole = role;
    if (role) sessionStorage.setItem(roleStorage, role);
    else sessionStorage.removeItem(roleStorage);
    updateAccess();
  }

  function showAccessError(message) {
    accessError.textContent = message;
    accessError.hidden = false;
  }

  function createProducerKey() {
    if (!window.crypto?.getRandomValues) throw new Error("Este navegador no permite generar llaves seguras.");
    const randomBytes = window.crypto.getRandomValues(new Uint8Array(24));
    return `ANGEL-${Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  }

  function displayGeneratedKey(key) {
    accessDialog.querySelector("[data-key-output]").value = key;
    accessDialog.querySelector("[data-generated-key]").hidden = false;
    accessDialog.querySelector("[data-key-label]").textContent = "Guarda esta llave de productor";
    accessDialog.querySelector("[data-key-message]").textContent = "La necesitarás para iniciar sesión. Se renovará después de cada acceso exitoso.";
  }

  function showAccessDialog() {
    accessError.hidden = true;
    const generateButton = accessDialog.querySelector("[data-generate-key]");
    const loginKeyButton = accessDialog.querySelector("[data-generate-login-key]");
    const generatedKey = accessDialog.querySelector("[data-generated-key]");
    const guestButton = accessDialog.querySelector("[data-access-guest]");
    const instructions = accessDialog.querySelector("[data-key-instructions]");
    try {
      const savedKey = localStorage.getItem(producerKeyStorage);
      if (currentRole === "producer") {
        accessDialog.querySelector("[data-key-output]").value = savedKey || "";
        accessDialog.querySelector("[data-key-label]").textContent = "Llave vigente para el siguiente productor";
        accessDialog.querySelector("[data-key-message]").textContent = "Comparte esta llave con el siguiente productor. La llave anterior ya no es válida.";
        instructions.textContent = "La llave cambia automáticamente cada vez que un productor inicia sesión.";
        generatedKey.hidden = !savedKey;
        generateButton.hidden = true;
        keyForm.hidden = true;
        guestButton.hidden = true;
      } else {
        generatedKey.hidden = true;
        generateButton.hidden = Boolean(savedKey);
        loginKeyButton.textContent = savedKey ? "Completar con llave vigente" : "Generar y completar llave";
        keyForm.hidden = false;
        guestButton.hidden = false;
        instructions.textContent = "Genera una llave para este navegador y consérvala. Cada inicio de sesión de productor la renueva.";
      }
    } catch (error) {
      showAccessError("No se pudo acceder al almacenamiento local del navegador.");
      generateButton.hidden = true;
    }
    if (!accessDialog.open) accessDialog.showModal();
  }

  document.querySelector("[data-open-access]")?.addEventListener("click", () => {
    if (currentRole) {
      if (currentRole === "guest") setRole("");
      showAccessDialog();
    } else {
      showAccessDialog();
    }
  });
  accessDialog.querySelector("[data-close-access]").addEventListener("click", () => {
    if (currentRole) accessDialog.close();
  });
  accessDialog.querySelector("[data-access-guest]").addEventListener("click", () => {
    setRole("guest");
    accessDialog.close();
    showMessage("Entraste como invitado. Puedes explorar y reproducir los cortometrajes.");
  });
  accessDialog.querySelector("[data-continue-access]").addEventListener("click", () => accessDialog.close());
  accessDialog.querySelector("[data-logout-session]").addEventListener("click", () => {
    setRole("");
    keyForm.reset();
    showMessage("Se cerró la sesión.");
    showAccessDialog();
  });
  accessDialog.querySelector("[data-generate-key]").addEventListener("click", () => {
    accessError.classList.remove("access-success");
    try {
      if (localStorage.getItem(producerKeyStorage)) {
        showAccessError("Ya existe una llave de productor en este navegador.");
        return;
      }
      const key = createProducerKey();
      localStorage.setItem(producerKeyStorage, key);
      keyForm.elements.producerKey.value = key;
      displayGeneratedKey(key);
      accessDialog.querySelector("[data-generate-key]").hidden = true;
      accessDialog.querySelector("[data-generate-login-key]").textContent = "Completar con llave vigente";
      showAccessError("Guarda la llave antes de cerrar. La necesitarás para iniciar sesión como productor.");
      accessError.classList.add("access-success");
    } catch (error) {
      showAccessError(error.message || "No se pudo generar o guardar la llave.");
      accessError.classList.remove("access-success");
    }
  });
  accessDialog.querySelector("[data-generate-login-key]").addEventListener("click", () => {
    accessError.classList.remove("access-success");
    try {
      let key = localStorage.getItem(producerKeyStorage);
      if (!key) {
        key = createProducerKey();
        localStorage.setItem(producerKeyStorage, key);
        accessDialog.querySelector("[data-generate-key]").hidden = true;
      }
      keyForm.elements.producerKey.value = key;
      displayGeneratedKey(key);
      accessDialog.querySelector("[data-generate-login-key]").textContent = "Completar con llave vigente";
      showAccessError("La llave vigente se completó en el campo. Guárdala antes de cerrar.");
      accessError.classList.add("access-success");
    } catch (error) {
      showAccessError(error.message || "No se pudo generar o completar la llave.");
      accessError.classList.remove("access-success");
    }
  });
  keyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const enteredKey = String(new FormData(keyForm).get("producerKey") || "").trim();
    let savedKey;
    try {
      savedKey = localStorage.getItem(producerKeyStorage);
    } catch (error) {
      showAccessError("No se pudo acceder al almacenamiento local del navegador.");
      return;
    }
    if (!savedKey || enteredKey !== savedKey) {
      accessError.classList.remove("access-success");
      showAccessError("La llave no es válida. Revisa la llave o genera una nueva en este navegador.");
      return;
    }
    try {
      const nextKey = createProducerKey();
      localStorage.setItem(producerKeyStorage, nextKey);
      setRole("producer");
      keyForm.reset();
      showAccessDialog();
      showMessage("Sesión iniciada. Se generó una nueva llave de acceso para el siguiente productor.");
    } catch (error) {
      accessError.classList.remove("access-success");
      showAccessError(error.message || "No se pudo renovar la llave de acceso.");
    }
  });
  accessDialog.addEventListener("close", () => {
    accessDialog.querySelector("[data-generated-key]").hidden = true;
    accessDialog.querySelector("[data-key-output]").value = "";
    accessError.classList.remove("access-success");
    if (!currentRole) window.setTimeout(() => {
      if (!currentRole && !accessDialog.open) accessDialog.showModal();
    });
  });
  accessDialog.addEventListener("cancel", (event) => {
    if (!currentRole) event.preventDefault();
  });
  accessDialog.addEventListener("click", (event) => {
    if (event.target === accessDialog && currentRole) accessDialog.close();
  });
  updateAccess();
  if (!currentRole) showAccessDialog();

  function openUpload() {
    if (currentRole !== "producer") {
      showAccessDialog();
      return;
    }
    if (!database) {
      showMessage("La biblioteca local aún no está disponible. Revisa los permisos del navegador e inténtalo de nuevo.");
      return;
    }
    uploadForm.reset();
    fileSelectionVersion += 1;
    selectedVideoMetadata = null;
    metadataPending = false;
    uploadForm.querySelector('[type="submit"]').disabled = false;
    memberInputs.replaceChildren();
    addMemberInput();
    uploadForm.querySelector("[data-upload-preview]").hidden = true;
    const coverPreview = uploadForm.querySelector("[data-cover-preview]");
    coverPreview.removeAttribute("src");
    coverPreview.hidden = false;
    metadataStatus.textContent = "";
    uploadDialog.querySelector("#upload-error").hidden = true;
    const select = uploadForm.querySelector('select[name="groupId"]');
    if (activeGroup) select.value = activeGroup.id;
    uploadDialog.showModal();
  }

  document.querySelectorAll("[data-open-upload]").forEach((button) => button.addEventListener("click", openUpload));
  document.querySelector("#previous-film")?.addEventListener("click", () => carousel?.scrollBy({ left: -carousel.clientWidth * 0.82, behavior: "smooth" }));
  document.querySelector("#next-film")?.addEventListener("click", () => carousel?.scrollBy({ left: carousel.clientWidth * 0.82, behavior: "smooth" }));

  uploadDialog.querySelectorAll("[data-close-upload]").forEach((button) => button.addEventListener("click", () => uploadDialog.close()));
  uploadDialog.addEventListener("click", (event) => {
    if (event.target === uploadDialog) uploadDialog.close();
  });

  uploadForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = uploadForm.querySelector("#upload-error");
    const submit = uploadForm.querySelector('[type="submit"]');
    const data = new FormData(uploadForm);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) {
      error.textContent = "Selecciona un archivo de video antes de publicar.";
      error.hidden = false;
      return;
    }
    if (metadataPending) {
      error.textContent = "Espera a que termine el análisis del video antes de publicar.";
      error.hidden = false;
      return;
    }
    if (!file.type.startsWith("video/") && !/\.(mp4|m4v|webm|ogv|ogg|mov|mkv|avi|mpg|mpeg)$/i.test(file.name)) {
      error.textContent = "El archivo seleccionado no parece ser un video compatible.";
      error.hidden = false;
      return;
    }

    const groupId = String(data.get("groupId"));
    const title = String(data.get("title")).trim();
    const description = String(data.get("description")).trim();
    const team = String(data.get("team") || "").trim();
    if (!getGroup(groupId) || !title || !description || !team) {
      error.textContent = "Completa el título, la descripción, el grupo y el nombre de tu equipo.";
      error.hidden = false;
      return;
    }

    const film = {
      id: `film-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      groupId,
      title,
      description,
      team,
      members: data.getAll("members").map((member) => String(member).trim()).filter(Boolean),
      genre: String(data.get("genre") || "").trim(),
      duration: formatDuration(selectedVideoMetadata?.duration) || String(data.get("duration") || "").trim(),
      width: selectedVideoMetadata?.width || 0,
      height: selectedVideoMetadata?.height || 0,
      poster: selectedVideoMetadata?.poster || "",
      file,
      fileName: file.name,
      reactions: [],
      comments: [],
      createdAt: Date.now()
    };

    submit.disabled = true;
    submit.textContent = "Publicando…";
    error.hidden = true;
    try {
      if (!database) throw new Error("La biblioteca local no está disponible en este navegador.");
      await saveFilm(database, film);
      films = await readFilms(database);
      renderFilms();
      uploadDialog.close();
      showMessage("El cortometraje se publicó y ya aparece en la cartelera.");
    } catch (saveError) {
      error.textContent = saveError.message || "No se pudo guardar el cortometraje.";
      error.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = "Publicar cortometraje";
    }
  });

  const detailDialog = document.createElement("dialog");
  detailDialog.className = "dialog-backdrop film-watch-dialog";
  detailDialog.id = "film-dialog";
  detailDialog.innerHTML = `
    <div class="film-watch">
      <header class="film-watch-header">
        <div class="film-watch-heading">
          <p class="film-watch-kicker">Angelflix · Cortometraje</p>
          <h2 id="dialog-title"></h2>
          <p class="film-watch-credits" id="dialog-credits"></p>
        </div>
        <button class="dialog-close" type="button" data-close-film aria-label="Cerrar cortometraje">×</button>
      </header>
      <div class="film-player-stage">
        <span class="film-player-label" aria-hidden="true">ANGELFLIX</span>
        <video class="dialog-video" id="dialog-video" controls playsinline preload="metadata"></video>
      </div>
      <div class="playback-tools" aria-label="Opciones de reproducción">
        <label class="playback-speed">Velocidad
          <select id="playback-speed" aria-label="Velocidad de reproducción">
            <option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>Normal</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option>
          </select>
        </label>
        <details class="equalizer-menu">
          <summary>Ecualizador</summary>
          <div class="equalizer-sliders">
            <label>Graves <input type="range" min="-12" max="12" value="0" data-eq="0" aria-label="Ecualizador de graves"></label>
            <label>Medios <input type="range" min="-12" max="12" value="0" data-eq="1" aria-label="Ecualizador de medios"></label>
            <label>Agudos <input type="range" min="-12" max="12" value="0" data-eq="2" aria-label="Ecualizador de agudos"></label>
          </div>
        </details>
      </div>
      <section class="film-watch-details" aria-label="Información del cortometraje">
        <div class="film-watch-description"><span class="film-detail-label">SINOPSIS</span><p class="dialog-description" id="dialog-description"></p></div>
        <div class="detail-members" id="dialog-members"></div>
      </section>
      <section class="film-feedback" aria-labelledby="feedback-title">
        <div class="feedback-heading"><h3 id="feedback-title">Opiniones</h3><span data-feedback-count></span></div>
        <div class="feedback-reactions" data-feedback-controls>
          <button type="button" class="reaction-button" data-reaction="like" aria-pressed="false"><span aria-hidden="true">↑</span> Me gusta <strong data-like-count>0</strong></button>
          <button type="button" class="reaction-button" data-reaction="dislike" aria-pressed="false"><span aria-hidden="true">↓</span> No me gusta <strong data-dislike-count>0</strong></button>
        </div>
        <form class="comment-form" data-comment-form>
          <label class="comment-name-label">Nombre <input name="name" maxlength="50" placeholder="Visitante"></label>
          <label class="comment-text-label">Añade un comentario <textarea name="comment" maxlength="1000" rows="2" required placeholder="Comparte tu opinión"></textarea></label>
          <button class="button button-light small-button" type="submit">Comentar</button>
        </form>
        <p class="feedback-readonly" data-feedback-readonly hidden>Vista de productor · solo lectura</p>
        <div class="comment-list" data-comment-list aria-live="polite"></div>
      </section>
      <div class="dialog-actions film-watch-actions"><button class="button button-outline" id="delete-film" type="button">Eliminar publicación</button><button class="button button-light" type="button" data-close-film>Volver a la cartelera</button></div>
    </div>`;
  document.body.append(detailDialog);
  const detailVideo = detailDialog.querySelector("#dialog-video");
  const filmPlayerStage = detailDialog.querySelector(".film-player-stage");
  const feedbackControls = detailDialog.querySelector("[data-feedback-controls]");
  const commentForm = detailDialog.querySelector("[data-comment-form]");
  const commentList = detailDialog.querySelector("[data-comment-list]");
  let audioContext;
  let equalizerFilters;
  let visitorId;
  let activeFilm;

  function getVisitorId() {
    if (visitorId) return visitorId;
    try {
      visitorId = localStorage.getItem("angelflix-visitor-id");
      if (!visitorId) {
        visitorId = window.crypto?.randomUUID?.() || `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem("angelflix-visitor-id", visitorId);
      }
    } catch {
      visitorId = `visitor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    return visitorId;
  }

  function renderFeedback(film) {
    const reactions = Array.isArray(film.reactions) ? film.reactions : [];
    const comments = Array.isArray(film.comments) ? film.comments : [];
    const isProducer = currentRole === "producer";
    const ownReaction = reactions.find((reaction) => reaction.visitorId === getVisitorId())?.value;
    detailDialog.querySelector("[data-like-count]").textContent = String(reactions.filter((reaction) => reaction.value === "like").length);
    detailDialog.querySelector("[data-dislike-count]").textContent = String(reactions.filter((reaction) => reaction.value === "dislike").length);
    detailDialog.querySelector("[data-feedback-count]").textContent = `${comments.length} ${comments.length === 1 ? "comentario" : "comentarios"}`;
    feedbackControls.hidden = isProducer;
    commentForm.hidden = isProducer;
    detailDialog.querySelector("[data-feedback-readonly]").hidden = !isProducer;
    feedbackControls.querySelectorAll("[data-reaction]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.reaction === ownReaction));
    });
    commentList.replaceChildren();
    [...comments].sort((a, b) => b.createdAt - a.createdAt).forEach((comment) => {
      const item = document.createElement("article");
      item.className = "comment-item";
      const header = document.createElement("div");
      header.className = "comment-meta";
      const name = document.createElement("strong");
      name.textContent = comment.name || "Visitante";
      const date = document.createElement("time");
      date.dateTime = new Date(comment.createdAt).toISOString();
      date.textContent = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(comment.createdAt);
      const text = document.createElement("p");
      text.textContent = comment.text;
      header.append(name, date);
      item.append(header, text);
      commentList.append(item);
    });
  }

  async function persistFeedback(update) {
    if (!database || !activeFilm) return;
    try {
      const updatedFilm = await updateFilmFeedback(database, activeFilm.id, update);
      if (!updatedFilm) throw new Error("No se encontró el cortometraje.");
      activeFilm = updatedFilm;
      films = films.map((film) => film.id === updatedFilm.id ? updatedFilm : film);
      renderFeedback(updatedFilm);
    } catch (error) {
      showMessage(error.message || "No se pudo guardar la opinión.");
    }
  }

  function setupEqualizer() {
    if (equalizerFilters) return true;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      showMessage("El ecualizador no está disponible en este navegador.");
      return false;
    }
    try {
      audioContext = new AudioContextClass();
      const source = audioContext.createMediaElementSource(detailVideo);
      equalizerFilters = [
        Object.assign(audioContext.createBiquadFilter(), { type: "lowshelf", frequency: 250 }),
        Object.assign(audioContext.createBiquadFilter(), { type: "peaking", frequency: 1000, Q: 1 }),
        Object.assign(audioContext.createBiquadFilter(), { type: "highshelf", frequency: 4000 })
      ];
      source.connect(equalizerFilters[0]);
      equalizerFilters[0].connect(equalizerFilters[1]);
      equalizerFilters[1].connect(equalizerFilters[2]);
      equalizerFilters[2].connect(audioContext.destination);
      return true;
    } catch {
      showMessage("No se pudo activar el ecualizador para este video.");
      return false;
    }
  }

  detailDialog.querySelector("#playback-speed").addEventListener("change", (event) => {
    detailVideo.playbackRate = Number(event.currentTarget.value);
  });
  detailDialog.querySelectorAll("[data-eq]").forEach((slider) => slider.addEventListener("input", async (event) => {
    if (!setupEqualizer()) return;
    if (audioContext.state === "suspended") await audioContext.resume();
    equalizerFilters[Number(event.currentTarget.dataset.eq)].gain.value = Number(event.currentTarget.value);
  }));
  feedbackControls.addEventListener("click", (event) => {
    const button = event.target.closest("[data-reaction]");
    if (!button || currentRole === "producer") return;
    const value = button.dataset.reaction;
    const id = getVisitorId();
    void persistFeedback((film) => {
      const reactions = Array.isArray(film.reactions) ? film.reactions : [];
      const existing = reactions.find((reaction) => reaction.visitorId === id);
      return { reactions: existing?.value === value
        ? reactions.filter((reaction) => reaction.visitorId !== id)
        : [...reactions.filter((reaction) => reaction.visitorId !== id), { visitorId: id, value }] };
    });
  });
  commentForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (currentRole === "producer") return;
    const data = new FormData(commentForm);
    const text = String(data.get("comment") || "").trim();
    if (!text) return;
    const comment = {
      id: `comment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: String(data.get("name") || "").trim() || "Visitante",
      text,
      createdAt: Date.now()
    };
    void persistFeedback((film) => ({ comments: [...(Array.isArray(film.comments) ? film.comments : []), comment] }));
    commentForm.elements.comment.value = "";
  });

  function fitFilmPlayer() {
    if (!activeFilm) return;
    const width = activeFilm.width || detailVideo.videoWidth;
    const height = activeFilm.height || detailVideo.videoHeight;
    const ratio = width && height ? width / height : 16 / 9;
    const availableWidth = filmPlayerStage.parentElement.clientWidth;
    const maxHeight = window.innerHeight * 0.6;
    filmPlayerStage.style.width = `${Math.min(availableWidth, maxHeight * ratio)}px`;
    filmPlayerStage.style.aspectRatio = `${ratio}`;
  }

  detailVideo.addEventListener("loadedmetadata", fitFilmPlayer);
  window.addEventListener("resize", fitFilmPlayer);

  function openFilm(id) {
    if (!currentRole) {
      showAccessDialog();
      return;
    }
    const film = films.find((item) => item.id === id);
    if (!film) return;
    activeFilm = film;
    detailDialog.querySelector("#playback-speed").value = "1";
    detailVideo.playbackRate = 1;
    detailDialog.querySelectorAll("[data-eq]").forEach((slider) => { slider.value = "0"; });
    if (equalizerFilters) equalizerFilters.forEach((filter) => { filter.gain.value = 0; });
    renderFeedback(film);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(film.file);
    filmPlayerStage.style.width = "";
    filmPlayerStage.style.aspectRatio = "";
    detailDialog.querySelector("#dialog-title").textContent = film.title;
    const fileDetails = [
      `Archivo: ${film.fileName || film.title}`,
      film.duration || "",
      film.width && film.height ? `${film.width} × ${film.height}` : "",
      film.genre || ""
    ].filter(Boolean);
    detailDialog.querySelector("#dialog-credits").textContent = `${getGroup(film.groupId)?.specialty || "Cortometraje"} · ${film.team} · ${fileDetails.join(" · ")}`;
    detailDialog.querySelector("#dialog-description").textContent = film.description;
    const members = detailDialog.querySelector("#dialog-members");
    members.replaceChildren();
    if (film.members?.length) {
      const heading = document.createElement("strong");
      heading.textContent = "Integrantes: ";
      const list = document.createElement("ul");
      film.members.forEach((member) => {
        const item = document.createElement("li");
        item.textContent = member;
        list.append(item);
      });
      members.append(heading, list);
    }
    detailVideo.src = objectUrl;
    detailDialog.querySelector("#delete-film").dataset.filmId = film.id;
    detailDialog.querySelector("#delete-film").hidden = currentRole !== "producer";
    detailDialog.showModal();
    fitFilmPlayer();
    detailVideo.play().catch((playError) => {
      if (playError.name === "NotAllowedError") showMessage("Pulsa reproducir en el video para comenzar.");
    });
  }

  document.addEventListener("click", (event) => {
    const card = event.target.closest("[data-film-id]");
    if (card) openFilm(card.dataset.filmId);
  });
  detailDialog.querySelectorAll("[data-close-film]").forEach((button) => button.addEventListener("click", () => detailDialog.close()));
  detailDialog.addEventListener("click", (event) => {
    if (event.target === detailDialog) detailDialog.close();
  });
  detailDialog.addEventListener("close", () => {
    activeFilm = undefined;
    detailVideo.pause();
    detailVideo.removeAttribute("src");
    detailVideo.load();
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    }
  });

  detailDialog.querySelector("#delete-film").addEventListener("click", async (event) => {
    if (currentRole !== "producer") {
      showMessage("Inicia sesión como productor para eliminar publicaciones.");
      return;
    }
    const id = event.currentTarget.dataset.filmId;
    if (!id || !window.confirm("¿Eliminar este cortometraje y su archivo guardado en este navegador?")) return;
    try {
      await removeFilm(database, id);
      films = await readFilms(database);
      detailDialog.close();
      renderFilms();
      showMessage("Se eliminó el cortometraje de la plataforma local.");
    } catch (error) {
      showMessage(error.message || "No se pudo eliminar el cortometraje.");
    }
  });

  createGroupMenu();
  renderFilms();
  openDatabase()
    .then((db) => {
      database = db;
      return readFilms(db);
    })
    .then((savedFilms) => {
      films = savedFilms;
      renderFilms();
      void backfillFilmPosters();
    })
    .catch((error) => {
      showMessage(error.message || "No se pudo abrir la biblioteca local.");
      renderGroupCards();
      const empty = document.querySelector("#home-empty, #group-empty");
      if (empty) {
        empty.hidden = false;
        empty.querySelector("p").textContent = "No se pudo acceder a la biblioteca local. Revisa los permisos del navegador e inténtalo de nuevo.";
      }
    });

  window.addEventListener("focus", async () => {
    if (!database) return;
    try {
      films = await readFilms(database);
      if (activeFilm) {
        const refreshedFilm = films.find((film) => film.id === activeFilm.id);
        if (refreshedFilm) {
          activeFilm = refreshedFilm;
          renderFeedback(refreshedFilm);
        }
      }
      renderFilms();
      void backfillFilmPosters();
    } catch (error) {
      showMessage(error.message || "No se pudo actualizar la biblioteca.");
    }
  });
})();
