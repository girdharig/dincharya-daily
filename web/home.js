(() => {
  const firstPanel = document.getElementById("home-first-picker");
  const firstOptions = document.getElementById("home-first-options");
  const firstSave = document.getElementById("home-first-save");
  const bottomOptions = document.getElementById("home-bottom-options");
  const bottomSave = document.getElementById("home-bottom-save");
  const currentText = document.getElementById("home-current-traditions");
  const editor = document.getElementById("home-tradition-editor");
  const personal = document.getElementById("home-personal");
  if (!personal) return;

  const valid = c => Array.isArray(c) ? c.filter(x => NAMES[x]) : [];
  const read = () => { try { const s = JSON.parse(localStorage.getItem("dina") || "null"); return valid(s && s.cultures); } catch { return []; } };
  let cultures = read(), firstChoice = cultures.slice(), bottomChoice = cultures.slice();
  const store = list => { cultures = [...new Set(valid(list))]; try { localStorage.setItem("dina", JSON.stringify({cultures})); } catch {} };
  const dayAfter = (date, amount = 1) => { const d = new Date(date + "T00:00"); d.setDate(d.getDate() + amount); return iso(d); };
  const dateToday = iso(new Date());
  const dayCount = date => Math.max(0, Math.round((Date.parse(date + "T00:00:00") - Date.parse(dateToday + "T00:00:00")) / 86400000));
  const datedType = item => {
    if (item.type === "ritual" && /\b(jayanti|panchami|purnima|amavasya|sankranti|janmashtami|navratri|diwali|holi|shivratri|ekadashi|utsav)\b/i.test(item.title)) return "festival";
    return item.type;
  };
  const isFestivalOrFast = item => ["festival", "fast"].includes(datedType(item));
  const artFor = (culture, type, title) => {
    const name = title.toLowerCase();
    if (/diwali|deepam|dhanteras|hanukkah|bandi chhor|tazaung|krathong|lamp|light/.test(name)) return "c-light";
    if (/purnima|uposatha|moon|rosh chodesh|white days|isra|sha.ban|bodhi/.test(name)) return "c-moon";
    if (/pongal|lohri|sankranti|bihu|harvest|tu bishvat/.test(name)) return "c-harvest";
    if (type === "fast") return "c-vows";
    return "s-" + culture;
  };
  function makePicker(target, choice, onChange) {
    target.replaceChildren(chipPicker(choice, onChange));
  }
  function updateTraditionLabels() {
    const names = cultures.map(c => NAMES[c]).join(", ");
    currentText.textContent = names ? "Showing today for " + names + ". This choice is saved on this device." : "Choose the traditions you want to see on this device.";
    firstPanel.hidden = Boolean(cultures.length);
    editor.open = !cultures.length;
  }
  makePicker(firstOptions, firstChoice, choice => { firstSave.disabled = !choice.length; });
  makePicker(bottomOptions, bottomChoice, choice => { bottomSave.disabled = !choice.length; });
  firstSave.disabled = !firstChoice.length;
  bottomSave.disabled = !bottomChoice.length;
  firstSave.addEventListener("click", async () => {
    if (!firstChoice.length) return;
    store(firstChoice); bottomChoice = cultures.slice(); makePicker(bottomOptions, bottomChoice, choice => { bottomSave.disabled = !choice.length; });
    updateTraditionLabels(); await loadHome(); document.getElementById("home-personal").scrollIntoView({behavior: "smooth", block: "start"});
  });
  bottomSave.addEventListener("click", async () => {
    if (!bottomChoice.length) return;
    store(bottomChoice); firstChoice = cultures.slice(); makePicker(firstOptions, firstChoice, choice => { firstSave.disabled = !choice.length; });
    updateTraditionLabels(); editor.open = false; await loadHome(); document.getElementById("home-personal").scrollIntoView({behavior: "smooth", block: "start"});
  });

  function heading(title, note) {
    return el("div", {class: "section-heading"}, [el("h2", {text: title}), note ? el("p", {class: "sub", text: note}) : ""]);
  }
  function eventCard(row) {
    const category = datedType(row);
    return el("article", {class: "item home-event", style: "--cc:" + COLORS[row.culture_id]}, [
      el("img", {class: "card-art", src: "img/" + artFor(row.culture_id, category, row.title) + ".svg", alt: "", loading: "lazy", width: "300", height: "96"}),
      el("div", {class: "meta", text: NAMES[row.culture_id] + " · " + (TYPES[category] || category)}), el("h3", {text: row.title}), el("p", {text: row.description || ""}),
      row.meaning ? el("details", {class: "why"}, [el("summary", {text: "Why it matters"}), el("p", {text: row.meaning})]) : "",
      cardActions(row.title, row.description || "", null, artFor(row.culture_id, category, row.title))
    ]);
  }
  function storyCard(story) {
    const image = story.art ? "img/" + story.art + ".svg" : "img/s-" + story.culture_id + (["hindu", "christian", "muslim", "buddhist"].includes(story.culture_id) ? ".jpg" : ".svg");
    return el("article", {class: "item story story-feature", style: "--cc:" + COLORS[story.culture_id]}, [
      el("img", {class: "card-art", src: image, alt: "Illustration for " + story.title, loading: "lazy", width: "800", height: "320"}),
      el("div", {class: "meta", text: NAMES[story.culture_id] + (story.source ? " · " + story.source : "")}), el("h3", {text: story.title}), el("p", {text: story.body}),
      story.lesson ? el("p", {class: "lesson"}, [el("strong", {text: "What it teaches: "}), story.lesson]) : "",
      el("div", {class: "acts"}, [storyAudioButton(story.title, story.body), cardActions(story.title, story.body, null, story.art || "s-" + story.culture_id)])
    ]);
  }
  function upcomingCard(row) {
    const n = dayCount(row.on_date), date = new Date(row.on_date + "T00:00"), category = datedType(row);
    return el("article", {class: "item upcoming-card", style: "--cc:" + COLORS[row.culture_id]}, [
      el("img", {class: "card-art", src: "img/" + artFor(row.culture_id, category, row.title) + ".svg", alt: "", loading: "lazy", width: "300", height: "96"}),
      el("div", {class: "upcoming-date"}, [el("strong", {text: date.toLocaleDateString(undefined, {day: "numeric", month: "short"})}), el("span", {text: n === 1 ? tr("Tomorrow") : "In " + n + " days"})]),
      el("div", {class: "meta", text: NAMES[row.culture_id] + " · " + (TYPES[category] || category)}), el("h3", {text: row.title}), row.description ? el("p", {text: row.description}) : ""
    ]);
  }
  function dashboard(items, stories, upcoming, offline = false) {
    personal.replaceChildren();
    const label = cultures.map(c => NAMES[c]).join(" + ");
    personal.append(el("section", {class: "home-day"}, [
      el("div", {class: "home-day-header"}, [el("div", {}, [el("p", {class: "eyebrow", text: "YOUR PERSONAL DAILY GUIDE"}), el("h2", {text: "Today, for " + label}), el("p", {class: "date", text: fmt(new Date())})]), el("a", {class: "linkbtn", href: "/app?view=today", text: "Open my daily plan"})]),
      offline ? el("p", {class: "offline", text: "You're offline. Showing saved stories and today's local suggestions; reconnect for live festival and calendar details."}) : ""
    ]));
    const observances = items.filter(isFestivalOrFast), rituals = items.filter(i => !isFestivalOrFast(i));
    personal.append(heading("Festivals and fasts today", observances.length ? observances.length + (observances.length === 1 ? " observance" : " observances") : "No festival or fast is listed today for your selected traditions."));
    if (observances.length) {
      const grid = el("div", {class: "today-cards"}, observances.map(eventCard)); personal.append(grid);
    }
    personal.append(heading("Rituals and practices for today", rituals.length ? "A small way to bring your tradition into the day." : "No daily ritual or practice is listed today."));
    if (rituals.length) personal.append(el("div", {class: "today-cards"}, rituals.map(eventCard)));
    personal.append(heading("A story from your tradition", stories.length ? stories.length + (stories.length === 1 ? " story for today" : " stories for today") : "A short reflection to carry into the day."));
    if (stories.length) personal.append(el("div", {class: "story-list"}, stories.slice(0, 4).map(storyCard)));
    const upcomingRows = upcoming.filter(r => isFestivalOrFast(r) && dayCount(r.on_date) > 0 && dayCount(r.on_date) <= 45).slice(0, 4);
    personal.append(heading("Coming up in your traditions", "Upcoming fasts and festivals · next 45 days"));
    if (upcomingRows.length) personal.append(el("div", {class: "upcoming-list"}, upcomingRows.map(upcomingCard)));
    else personal.append(el("p", {class: "empty-state", text: "No upcoming fasts or festivals are listed yet. Dates may vary by region and community."}));
    personal.append(el("p", {class: "hint home-calendar-note"}, ["Lunar dates can vary by region and community. ", el("a", {href: "/app?view=cal", text: "See your full calendar"})]));
  }
  async function loadHome() {
    if (!cultures.length) { personal.replaceChildren(); return; }
    personal.replaceChildren(el("p", {class: "home-loading", role: "status", text: "Loading today's traditions…"}));
    const today = iso(new Date()), args = extras => ({p_cultures: cultures, p_lang: LANG, ...extras});
    try {
      const results = await Promise.allSettled([
        rpc("today_items", args({p_date: today})), rpc("story_for", args({p_date: today})),
        rpc("upcoming_items", args({p_from: dayAfter(today), p_days: 45}))
      ]);
      const items = results[0].status === "fulfilled" ? results[0].value : [];
      const remoteStories = results[1].status === "fulfilled" ? results[1].value : [];
      const upcoming = results[2].status === "fulfilled" ? results[2].value : [];
      const stories = [...remoteStories, ...dailyStoriesFor(cultures, today)].filter((s, i, all) => all.findIndex(x => x.culture_id === s.culture_id && x.title === s.title) === i);
      dashboard(items, stories, upcoming, results.some(r => r.status === "rejected"));
    } catch {
      const stories = dailyStoriesFor(cultures, today);
      dashboard([], stories, [], true);
    }
  }
  updateTraditionLabels();
  loadHome();
})();

