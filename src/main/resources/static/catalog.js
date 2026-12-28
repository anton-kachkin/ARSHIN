"use strict";

const byId = id => document.getElementById(id);
let cards = [];

function element(tag, text, className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
}

function values(items) {
    return Array.isArray(items) ? items.join(", ") : items || "";
}

function period(item) {
    const date = value => value.split("-").reverse().join(".");
    return [item.valid_from && "с " + date(item.valid_from), item.valid_to && "по " + date(item.valid_to)]
        .filter(Boolean).join(" ") || "Даты не указаны";
}

function section(title, items, isMethod, number) {
    const box = document.createElement("section");
    box.append(element("strong", title));
    if (!items?.length) box.append(element("p", "Сведения отсутствуют"));
    for (const item of items || []) {
        const name = isMethod ? [item.dec_num, item.title].filter(Boolean).join(" · ") : item.mpi + " мес.";
        const line = element("p", "");
        if (isMethod && /^https:\/\//i.test(item.doc_url)) {
            const link = element("a", name || "Документ");
            link.href = item.doc_url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            line.append(link);
        } else {
            line.append(element("b", name));
        }
        if (item.parameter) line.append(element("span", item.parameter));
        line.append(element("span", period(item)));
        box.append(line);
        if (isMethod && item.doc_url) {
            const form = element("form", "", "inline");
            const input = element("input", "");
            input.placeholder = "Обозначение для журнала";
            input.setAttribute("aria-label", input.placeholder);
            input.maxLength = 128;
            input.value = item.localLabel || "";
            const save = element("button", "Сохранить");
            form.append(input, save);
            const status = element("span", "");
            status.setAttribute("role", "status");
            form.onsubmit = async event => {
                event.preventDefault();
                save.disabled = true;
                const label = input.value.trim();
                try {
                    const response = await fetch("/api/type/method", {
                        method:"POST", headers:{"Content-Type":"application/json"},
                        body:JSON.stringify({number, url:item.doc_url, label})
                    });
                    if (!response.ok) throw new Error();
                    item.localLabel = label;
                    status.textContent = label ? "Сохранено для этого документа" : "Обозначение удалено";
                } catch {
                    status.textContent = "Не удалось сохранить. Обновите карточку.";
                } finally {
                    save.disabled = false;
                }
            };
            box.append(form, status);
        }
    }
    return box;
}

function render(openNumber) {
    const query = byId("search").value.toLowerCase().trim();
    const box = byId("cards");
    box.replaceChildren();
    for (const card of cards) {
        const g = card.general;
        const names = [g.number, g.title, values(g.notation), values(g.modification),
            ...(card.meth || []).flatMap(item => [item.title, item.dec_num, item.localLabel])];
        if (!names.join(" ").toLowerCase().includes(query)) continue;
        const details = document.createElement("details");
        details.open = openNumber === g.number;
        const summary = element("summary", "");
        const heading = element("div", "");
        heading.append(element("strong", g.title), element("span", values(g.notation)));
        const stamp = element("div", card.stale ? "Пора обновить" : "Проверено");
        stamp.append(element("span", new Date(card.checkedAt).toLocaleString("ru-RU")));
        summary.append(element("strong", g.number), heading,
            element("div", "Тип · " + period(g)), stamp);
        const grid = element("div", "", "grid");
        grid.append(section("Методики поверки", card.meth, true, g.number), section("Межповерочные интервалы", card.mpi, false));
        const actions = element("div", "", "bar");
        const refresh = element("button", "Обновить из Аршина");
        refresh.onclick = () => importCard(g.number, true, refresh);
        actions.append(element("p", "Модификации: " + (values(g.modification) || "не указаны")), refresh);
        details.append(summary, grid, actions);
        box.append(details);
    }
    if (!box.childElementCount) {
        box.append(element("p", query ? "Совпадений нет" : "Введите номер типа выше или найдите его в форме поверки.", "empty"));
    }
}

async function load(openNumber) {
    const response = await fetch("/api/types");
    if (!response.ok) throw new Error();
    cards = await response.json();
    render(openNumber);
}

async function importCard(number, refresh, button) {
    button.disabled = true;
    const status = byId("status");
    status.textContent = "Проверяем сведения…";
    try {
        const response = await fetch("/api/type" + (refresh ? "/refresh" : "") + "?number=" + encodeURIComponent(number),
            {method:refresh ? "POST" : "GET"});
        if (response.status === 404) {
            status.textContent = "Однозначного совпадения нет. Проверьте регистрационный номер типа.";
            return;
        }
        if (!response.ok) throw new Error();
        const card = await response.json();
        byId("search").value = "";
        if (!refresh) byId("number").value = "";
        await load(card.general.number);
        status.textContent = card.stale ? "Проверка не удалась. Показана сохранённая версия." : "";
        document.querySelector("details[open]")?.scrollIntoView({block:"nearest"});
    } catch {
        status.textContent = "Не удалось загрузить сведения. Повторите проверку позже.";
    } finally {
        button.disabled = false;
    }
}

byId("importType").onsubmit = event => {
    event.preventDefault();
    importCard(byId("number").value.trim(), false, event.submitter);
};
byId("search").oninput = () => render();
load().catch(() => byId("status").textContent = "Не удалось открыть справочник.");
