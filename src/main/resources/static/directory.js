"use strict";

const directory = (() => {
    const get = id => document.getElementById(id);
    const titles = {
        person: "Поверители",
        sample: "Стандартные образцы",
        instrument: "СИ, применяемые при поверке"
    };
    const search = get("directorySearch");
    const rows = get("directoryRows");
    const endpoint = "/api/directory";
    let category;
    let entries = [];
    let request;
    let selectEntry;

    function describe(entry) {
        if (entry.person) {
            return [entry.person.metrologist, "Шифр · " + entry.person.signCipher];
        }
        if (entry.sample) {
            const sample = entry.sample;
            const info = [sample.typeNumber, sample.year + " г.", sample.batch, sample.characteristics];
            return [entry.title || "Стандартный образец", info.filter(Boolean).join(" · ")];
        }
        const instrument = entry.instrument;
        const prefix = instrument.numberKind === "factory" ? "Зав. № " : "Инв. № ";
        return [entry.title || "Средство измерений", instrument.typeNumber + " · " + prefix + instrument.number];
    }

    function button(text, action) {
        const node = document.createElement("button");
        node.type = "button";
        node.textContent = text;
        node.onclick = action;
        return node;
    }

    function render() {
        const query = search.value.trim().toLowerCase();
        rows.replaceChildren();
        for (const entry of entries) {
            const [name, detail] = describe(entry);
            if (!(name + " " + detail).toLowerCase().includes(query)) continue;
            const row = document.createElement("div");
            row.className = "directoryRow";
            const text = document.createElement("div");
            const heading = document.createElement("strong");
            heading.textContent = name;
            const description = document.createElement("p");
            description.textContent = detail;
            text.append(heading, description);
            row.append(text);
            if (selectEntry) {
                row.append(button("Выбрать", () => selectEntry(entry[category])));
            } else {
                row.append(button("Изменить", () => edit(entry)), button("Удалить", () => remove(entry)));
            }
            rows.append(row);
        }
        if (!rows.childElementCount) rows.textContent = query ? "Совпадений нет" : "Справочник пока пуст";
    }

    async function load(type, onSelect = null) {
        request?.abort();
        request = new AbortController();
        category = type;
        selectEntry = onSelect;
        entries = [];
        rows.textContent = "Загрузка…";
        search.disabled = true;
        try {
            const response = await fetch(endpoint + "/" + type, {signal:request.signal});
            if (!response.ok) throw new Error();
            entries = await response.json();
            entries.sort((a,b) => describe(a).join(" ").localeCompare(describe(b).join(" "), "ru", {numeric:true}));
            search.disabled = false;
            render();
            if (onSelect && get("directoryPicker").open) search.focus();
        } catch (error) {
            if (error.name !== "AbortError") rows.textContent = "Не удалось загрузить справочник.";
        }
    }

    async function remove(entry) {
        if (!confirm("Удалить из справочника? " + describe(entry).join(" · "))) return;
        const type = category;
        try {
            const response = await fetch(endpoint + "/" + entry.id + "?revision=" + entry.revision, {method:"DELETE"});
            if (!response.ok) throw new Error();
        } catch {
            alert("Не удалось удалить запись. Проверьте актуальные данные.");
        }
        if (category === type) load(type);
    }

    function edit(entry = {id:crypto.randomUUID(), revision:0}) {
        const type = category;
        const form = get("itemForm");
        const dialog = get("itemDialog");
        form.reset();
        get("itemError").textContent = "";
        get("editTitle").textContent = titles[type];
        for (const group of ["person","equipment","sample","instrument"]) {
            const fieldset = get(group + "Fields");
            const visible = group === type || (group === "equipment" && type !== "person");
            fieldset.hidden = fieldset.disabled = !visible;
        }
        get("typeLabel").textContent = type === "sample" ? "Номер типа СО *" : "Номер типа СИ *";
        form.elements.typeNumber.maxLength = type === "sample" ? 128 : 32;
        for (const [name,value] of Object.entries({...entry[type], title:entry.title})) {
            form.elements.namedItem(name).value = value ?? "";
        }
        form.elements.signCipher.oninput = event => event.target.value = event.target.value.toUpperCase();
        form.onsubmit = async event => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(form));
            for (const key of Object.keys(data)) data[key] = data[key].trim();
            if (type === "sample") data.year = Number(data.year);
            const {title, ...values} = data;
            const payload = {id:entry.id, revision:entry.revision, title, [type]:values};
            form.inert = true;
            try {
                const response = await fetch(endpoint, {
                    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)
                });
                if (response.status === 409) {
                    get("itemError").textContent = "Запись изменилась. Закройте окно и откройте запись заново.";
                    await load(type);
                    return;
                }
                if (!response.ok) throw new Error();
                dialog.close();
                search.value = "";
                await load(type);
            } catch {
                get("itemError").textContent = "Не удалось сохранить. Проверьте обязательные поля и соединение.";
            } finally {
                form.inert = false;
            }
        };
        dialog.oncancel = event => { if (form.inert) event.preventDefault(); };
        dialog.showModal();
    }

    function switchTab() {
        const hash = location.hash.slice(1);
        const type = Object.hasOwn(titles,hash) ? hash : "types";
        for (const tab of document.querySelectorAll(".tabs a")) {
            tab.classList.toggle("active", tab.hash === "#" + type);
        }
        get("typesView").hidden = type !== "types";
        get("directoryView").hidden = type === "types";
        if (type === "types") return;
        get("directoryTitle").textContent = titles[type];
        get("newItem").textContent = {person:"Добавить поверителя", sample:"Добавить образец", instrument:"Добавить СИ"}[type];
        search.value = "";
        load(type);
    }

    search.oninput = render;
    if (get("directoryView")) {
        get("newItem").onclick = () => edit();
        get("closeItem").onclick = () => get("itemDialog").close();
        window.addEventListener("hashchange",switchTab);
        switchTab();
    }

    function pick(type, callback) {
        const dialog = get("directoryPicker");
        get("pickTitle").textContent = titles[type];
        get("manageDirectory").href = "/catalog.html#" + type;
        get("dismissPicker").onclick = () => dialog.close();
        search.value = "";
        dialog.showModal();
        load(type, values => {
            callback(values);
            dialog.close();
        });
    }

    return {pick};
})();
