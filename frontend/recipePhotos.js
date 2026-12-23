const RecipePhotos = (() => {
  const maxPhotoEdge = 768;
  const minPhotoEdge = 256;
  const maxPhotoBytes = 128 * 1024;

  function imageURL(value) {
    try {
      const url = new URL(value);
      if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {}
    return "";
  }

  function source(recipeId, path) {
    if (typeof path !== "string") return "";
    if (/^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(path)) return path;
    return imageURL(path) || RecipeService.imageSource(recipeId, path);
  }

  function cover(recipe) {
    for (const path of recipe.image_paths || []) {
      const src = source(recipe.id, path);
      if (src) return src;
    }
    return "";
  }

  function thumbnail(recipe) {
    return typeof recipe.coverThumbnail === "string" ? imageURL(recipe.coverThumbnail) || "" : "";
  }

  function deferredCover(recipe) {
    for (const path of recipe.image_paths || []) {
      if (source(recipe.id,path)) return "";
      if (RecipeService.canLoadRecipeImage(recipe.id,path)) return path;
    }
    return "";
  }

  let photoObserver;
  let activePhotos = 0;
  const queuedPhotos = [];

  function loadArtwork() {
    while (activePhotos < 4 && queuedPhotos.length) {
      const fallback = queuedPhotos.shift();
      if (!fallback.isConnected) continue;
      const {photoRecipe,photoPath,photoAlt} = fallback.dataset;
      activePhotos++;
      void RecipeService.loadRecipeImage(photoRecipe,photoPath).then(src => {
        if (!src || !fallback.isConnected) return;
        const image = document.createElement("img");
        image.alt = photoAlt;
        image.addEventListener("load", () => fallback.replaceWith(image), {once:true});
        image.src = src;
      }).finally(() => {
        activePhotos--;
        loadArtwork();
      });
    }
  }

  function bindArtwork(root) {
    photoObserver?.disconnect();
    for (const fallback of root.querySelectorAll("[data-photo-path]")) {
      if (fallback.hasAttribute("data-lazy-photo") && "IntersectionObserver" in window) {
        photoObserver ||= new IntersectionObserver(entries => {
          for (const {target,isIntersecting} of entries) {
            if (!isIntersecting) continue;
            photoObserver.unobserve(target);
            queuedPhotos.push(target);
          }
          loadArtwork();
        }, {rootMargin:"180px"});
        photoObserver.observe(fallback);
      } else queuedPhotos.unshift(fallback);
    }
    loadArtwork();
  }

  function render(fileId, {camera = false} = {}) {
    const urlId = `${fileId}-url`;
    const cameraTitleId = `${fileId}-camera-title`;
    return `<div class="recipe-photos" data-recipe-photos>
      <div class="photo-controls">
        <input id="${fileId}" type="file" accept="image/*" aria-label="Choose recipe photos" multiple>
        ${camera ? '<button type="button" class="button button-ghost" data-open-photo-camera aria-haspopup="dialog" hidden>Camera</button>' : ""}
        <button type="button" class="button button-ghost" data-paste-photo>Paste image</button>
      </div>
      ${camera ? `<dialog class="photo-camera-dialog" data-photo-camera aria-labelledby="${cameraTitleId}">
        <h2 id="${cameraTitleId}">Camera</h2>
        <p data-camera-opening role="status">Opening camera…</p>
        <video muted playsinline hidden></video>
        <div class="photo-controls">
          <button type="button" class="button button-primary" data-capture-photo disabled>Take photo</button>
          <button type="button" class="button button-ghost" data-close-photo-camera autofocus>Cancel</button>
        </div>
      </dialog>` : ""}
      <label class="photo-url-label" for="${urlId}">Image URL</label>
      <div class="photo-url-controls">
        <input id="${urlId}" class="input" type="text" inputmode="url" autocomplete="off" placeholder="https://…" data-photo-url>
        <button type="button" class="button button-ghost" data-add-photo-url>Add URL</button>
      </div>
      <ul class="image-previews" data-photo-previews hidden></ul>
      <p class="photo-status" data-photo-status role="status"></p>
    </div>`;
  }

  function loadImage(url) {
    return new Promise((resolve,reject) => {
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      const failed = () => {
        clearTimeout(timeout);
        image.onload = image.onerror = null;
        reject(new Error("Could not load that image."));
      };
      const timeout = setTimeout(failed, 10000);
      image.onload = () => {
        clearTimeout(timeout);
        resolve(image);
      };
      image.onerror = failed;
      image.src = url;
    });
  }

  function encode(canvas, type, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
  }

  function photoDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function encodePhoto(image, width, height) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    const originalEdge = Math.max(width, height);
    let edge = Math.min(originalEdge, maxPhotoEdge);
    let type = "image/webp";
    while (true) {
      const scale = edge / originalEdge;
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [.8, .65, .5]) {
        let photo = await encode(canvas, type, quality);
        if (type === "image/webp" && photo?.type === "image/png") {
          if (photo.size > 0 && photo.size <= maxPhotoBytes) return await photoDataURL(photo);
          type = "image/jpeg";
          photo = await encode(canvas, type, quality);
        }
        if (photo?.type !== type || !photo.size) throw new Error("Could not prepare that photo.");
        if (photo.size <= maxPhotoBytes) return await photoDataURL(photo);
      }
      if (edge <= minPhotoEdge) throw new Error("Could not make that photo small enough.");
      edge = Math.max(minPhotoEdge, Math.floor(edge * .75));
    }
  }

  async function convertFile(file) {
    const objectURL = URL.createObjectURL(file);
    try {
      const image = await loadImage(objectURL);
      return await encodePhoto(image, image.naturalWidth, image.naturalHeight);
    } finally { URL.revokeObjectURL(objectURL); }
  }

  function stopCameraStream(stream) {
    stream?.getTracks().forEach(track => track.stop());
  }

  function bindCamera(picker, dialog, addPhoto, show, onChange) {
    const devices = navigator.mediaDevices;
    if (!devices?.enumerateDevices || !devices.getUserMedia || !dialog.showModal) return;
    const trigger = picker.querySelector("[data-open-photo-camera]");
    const video = dialog.querySelector("video");
    const opening = dialog.querySelector("[data-camera-opening]");
    const capture = dialog.querySelector("[data-capture-photo]");
    const cancel = dialog.querySelector("[data-close-photo-camera]");
    let closeCamera;

    void devices.enumerateDevices().then(available => {
      trigger.hidden = !available.some(device => device.kind === "videoinput");
    }).catch(() => {});

    trigger.addEventListener("click", async () => {
      if (closeCamera || picker.inert) return;
      let stream;
      const observer = new MutationObserver(() => {
        if (!dialog.isConnected) close();
      });
      function close() {
        closeCamera = null;
        observer.disconnect();
        window.removeEventListener("pagehide", close);
        stopCameraStream(stream);
        video.srcObject = null;
        dialog.close();
        if (dialog.isConnected) onChange();
      }

      capture.disabled = true;
      video.hidden = true;
      opening.hidden = false;
      show("");
      dialog.showModal();
      closeCamera = close;
      observer.observe(document.body, {childList: true, subtree: true});
      window.addEventListener("pagehide", close);
      onChange();
      try {
        stream = await devices.getUserMedia({video: {facingMode: {ideal: "environment"}}});
        if (closeCamera !== close) {
          stopCameraStream(stream);
          return;
        }
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        if (closeCamera !== close) return;
        opening.hidden = true;
        capture.disabled = false;
      } catch (error) {
        if (closeCamera !== close) return;
        close();
        if (error.name === "NotFoundError") trigger.hidden = true;
        show(error.name === "NotAllowedError"
          ? "Allow camera access in your browser and try again, or choose a photo file."
          : "Could not open the camera. Try again or choose a photo file.");
      }
    });

    cancel.addEventListener("click", () => closeCamera?.());
    dialog.addEventListener("close", () => {
      if (!dialog.open) closeCamera?.();
    });
    dialog.addEventListener("cancel", event => {
      event.preventDefault();
      closeCamera?.();
    });
    capture.addEventListener("click", () => {
      if (!closeCamera || !video.videoWidth || !video.videoHeight) return;
      try {
        const frame = document.createElement("canvas");
        const scale = Math.min(maxPhotoEdge / Math.max(video.videoWidth, video.videoHeight), 1);
        frame.width = Math.max(1, Math.round(video.videoWidth * scale));
        frame.height = Math.max(1, Math.round(video.videoHeight * scale));
        frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
        closeCamera();
        addPhoto(frame);
      } catch {
        closeCamera?.();
        show("Could not take that photo. Try again or choose a photo file.");
      }
    });
  }

  function bind(form, recipe, onChange) {
    const picker = form.querySelector("[data-recipe-photos]");
    const file = picker.querySelector('input[type="file"]');
    const paste = picker.querySelector("[data-paste-photo]");
    const url = picker.querySelector("[data-photo-url]");
    const addURL = picker.querySelector("[data-add-photo-url]");
    const previews = picker.querySelector("[data-photo-previews]");
    const status = picker.querySelector("[data-photo-status]");
    const camera = picker.querySelector("[data-photo-camera]");
    const images = (recipe?.image_paths || []).filter(Boolean);
    let busy = false;

    function show(message) { status.textContent = message; }

    function drawPreviews() {
      previews.hidden = images.length === 0;
      previews.replaceChildren(...images.map((path, index) => {
        const row = document.createElement("li");
        const image = document.createElement("img");
        image.className = "image-preview";
        image.alt = `Recipe photo ${index + 1}`;
        image.referrerPolicy = "no-referrer";
        const fallback = document.createElement("span");
        fallback.className = "photo-preview-unavailable";
        fallback.textContent = "Preview unavailable";
        const src = source(recipe?.id, path);
        image.hidden = !src;
        fallback.hidden = Boolean(src);
        image.addEventListener("error", () => {
          image.hidden = true;
          fallback.hidden = false;
        });
        if (src) image.src = src;
        else if (RecipeService.canLoadRecipeImage(recipe?.id,path)) {
          void RecipeService.loadRecipeImage(recipe.id,path).then(loaded => {
            if (!loaded || !row.isConnected) return;
            image.hidden = false;
            fallback.hidden = true;
            image.src = loaded;
          });
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon-button photo-remove";
        remove.setAttribute("aria-label", `Remove photo ${index + 1}`);
        remove.innerHTML = Forms.deleteIcon;
        remove.addEventListener("click", () => {
          if (busy) return;
          images.splice(index, 1);
          drawPreviews();
          (previews.children[index]?.querySelector("button") || file).focus();
          onChange();
        });
        row.append(image, fallback, remove);
        return row;
      }));
    }

    async function process(operation) {
      if (busy || picker.inert) return false;
      busy = true;
      picker.inert = true;
      show("");
      onChange();
      try {
        await operation();
        return true;
      } catch (error) {
        show(error.message || "Could not add that image.");
        return false;
      } finally {
        busy = false;
        picker.inert = false;
        drawPreviews();
        onChange();
      }
    }

    async function appendFiles(files) {
      let failed = false;
      for (const selected of files) {
        try {
          const image = await convertFile(selected);
          if (!images.includes(image)) images.push(image);
        } catch { failed = true; }
      }
      if (failed) throw new Error("Some photos could not be prepared. Try a smaller PNG, JPEG, or WebP file.");
    }

    function addPendingURL() {
      const entered = url.value.trim();
      if (!entered) return Promise.resolve(true);
      const address = imageURL(entered);
      if (!address) {
        show("Enter a full image URL starting with https:// or http://.");
        url.focus();
        return Promise.resolve(false);
      }
      return process(async () => {
        await loadImage(address);
        if (!images.includes(address)) images.push(address);
        url.value = "";
      });
    }

    file.addEventListener("change", () => {
      const files = Array.from(file.files);
      file.value = "";
      if (files.length) void process(() => appendFiles(files));
    });
    form.addEventListener("paste", event => {
      const files = Array.from(event.clipboardData?.files || []).filter(item => item.type.startsWith("image/"));
      if (files.length && !picker.inert) {
        event.preventDefault();
        void process(() => appendFiles(files));
      }
    });
    paste.addEventListener("click", () => void process(async () => {
      let entries;
      try { entries = await navigator.clipboard.read(); }
      catch { throw new Error("Use your device’s Paste command in the form, or choose an image file."); }
      const files = [];
      for (const entry of entries) {
        const imageType = entry.types.find(type => type.startsWith("image/"));
        if (imageType) files.push(await entry.getType(imageType));
      }
      if (!files.length) throw new Error("Copy an image first, then try Paste image again.");
      await appendFiles(files);
    }));
    if (camera) bindCamera(picker, camera, frame => void process(async () => {
      const image = await encodePhoto(frame, frame.width, frame.height);
      if (!images.includes(image)) images.push(image);
    }), show, onChange);
    url.addEventListener("input", onChange);
    url.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        void addPendingURL();
      }
    });
    addURL.addEventListener("click", () => void addPendingURL());
    drawPreviews();

    return {
      snapshot: () => [...images],
      isBusy: () => busy || Boolean(camera?.open),
      hasPendingURL: () => Boolean(url.value.trim()),
      addPendingURL
    };
  }

  return {render, bind, cover, thumbnail, deferredCover, bindArtwork};
})();
