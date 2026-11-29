// Health Check scoring engine for Dincharya.
// Pure client-side; no network calls. Results are general wellness guidance only.
(function (global) {
  "use strict";

  const OPT = {
    sex: [["female", "Female"], ["male", "Male"], ["other", "Prefer not to say"]],
    activity: [["0", "None"], ["1-74", "Under 75 min"], ["75-149", "75–149 min"], ["150-299", "150–299 min"], ["300+", "300 min or more"]],
    strength: [["0", "None"], ["1", "1 day"], ["2", "2 days"], ["3+", "3 or more days"]],
    sitting: [["0-4", "Under 4 hours"], ["4-6", "4–6 hours"], ["6-8", "6–8 hours"], ["8+", "More than 8 hours"]],
    sleep: [["under5", "Under 5 hours"], ["5-6", "5–6 hours"], ["7-8", "7–8 hours"], ["9+", "9 hours or more"]],
    rested: [["rarely", "Rarely"], ["sometimes", "Sometimes"], ["usually", "Usually"], ["always", "Almost always"]],
    veg: [["0-1", "0–1"], ["2", "2"], ["3-4", "3–4"], ["5+", "5 or more"]],
    sweets: [["0", "None"], ["1-2", "1–2"], ["3-6", "3–6"], ["7+", "Every day or more"]],
    fried: [["0", "None"], ["1-2", "1–2"], ["3-6", "3–6"], ["7+", "Every day or more"]],
    tobacco: [["never", "Never"], ["former", "Used to, not now"], ["sometimes", "Sometimes"], ["daily", "Daily"]],
    alcohol: [["never", "Never"], ["monthly", "Monthly or less"], ["weekly", "Weekly"], ["daily", "Most days"]],
  };

  const SCALE5 = [
    ["0", "Never"], ["1", "Almost never"], ["2", "Sometimes"], ["3", "Fairly often"], ["4", "Very often"],
  ];
  const SCALE4 = [
    ["0", "Not at all"], ["1", "Several days"], ["2", "More than half the days"], ["3", "Nearly every day"],
  ];

  const STRESS_Q = [
    ["Unable to control important things in your life"],
    ["Confident about handling personal problems"],
    ["Things were going your way"],
    ["Difficulties piling up so high you could not overcome them"],
  ];
  const MOOD_Q = [
    "Little interest or pleasure in doing things",
    "Feeling down, depressed or hopeless",
  ];

  const FLAGS = {
    urgent: [
      ["chest", "Chest pain, pressure or tightness"],
      ["breath", "Sudden severe shortness of breath"],
      ["face", "Face drooping, arm weakness or speech difficulty (possible stroke)"],
      ["suicide", "Thoughts of harming yourself or ending your life"],
      ["blood", "Coughing or vomiting blood"],
      ["uncon", "Fainting or loss of consciousness recently"],
    ],
    soon: [
      ["weight", "Unexplained weight loss"],
      ["fever", "Fever lasting more than a week"],
      ["urine", "Blood in urine or stools"],
      ["lump", "A new lump that is growing"],
      ["night", "Drenching night sweats"],
      ["vision", "Sudden change in vision"],
    ],
  };

  const TITLE = {
    bmi: "Weight and shape",
    activity: "Movement",
    strength: "Strength",
    sitting: "Sitting time",
    sleep: "Sleep",
    eating: "Eating",
    tobacco: "Tobacco",
    alcohol: "Alcohol",
    stress: "Stress",
    mood: "Mood",
  };

  function feetInchesToCm(feet, inches) {
    const f = Number(feet) || 0, i = Number(inches) || 0;
    return Math.round((f * 12 + i) * 2.54 * 10) / 10;
  }
  function poundsToKg(lb) {
    return Math.round(Number(lb) * 0.453592 * 10) / 10;
  }

  function bmiScale(bmi) {
    // Visual scale from BMI 15 to 35
    const clamp = (v) => Math.max(0, Math.min(100, v));
    const pos = clamp(((bmi - 15) / 20) * 100);
    const zones = [
      { from: 0, width: ((18.5 - 15) / 20) * 100, level: "attention" }, // underweight
      { from: ((18.5 - 15) / 20) * 100, width: ((23 - 18.5) / 20) * 100, level: "good" }, // healthy (Asian cut-off)
      { from: ((23 - 15) / 20) * 100, width: ((25 - 23) / 20) * 100, level: "improve" }, // overweight
      { from: ((25 - 15) / 20) * 100, width: ((35 - 25) / 20) * 100, level: "attention" }, // obese
    ];
    return { pos, zones };
  }

  function levelFrom(goodCond, improveCond) {
    if (goodCond) return "good";
    if (improveCond) return "improve";
    return "attention";
  }

  function assess(a) {
    const areas = [];
    const urgent = [];
    const soon = [];
    const age = Number(a.age) || 0;

    if (age > 0 && age < 18) {
      return { reason: "This check is for adults 18 and over. Please speak with a parent or guardian and a doctor.", areas: [], urgent: [], soon: [], counts: { good: 0, improve: 0, attention: 0 } };
    }

    // Flags first
    (a.flags || []).forEach((k) => {
      const u = FLAGS.urgent.find((x) => x[0] === k);
      const s = FLAGS.soon.find((x) => x[0] === k);
      if (u) urgent.push(u[1]);
      if (s) soon.push(s[1]);
    });

    // BMI
    const h = Number(a.height), w = Number(a.weight);
    if (h > 50 && w > 20) {
      const bmi = Math.round((w / ((h / 100) ** 2)) * 10) / 10;
      let level = "good", tip = "Your BMI is in a healthy range for most adults of Asian ancestry.";
      if (bmi < 18.5) { level = "attention"; tip = "BMI is low. If unintentional, speak with a doctor."; }
      else if (bmi >= 25) { level = "attention"; tip = "BMI is high. Small daily changes in food and movement help."; }
      else if (bmi >= 23) { level = "improve"; tip = "BMI is a little high (Asian cut-off is 23). Focus on vegetables and daily walking."; }
      // Waist
      let waistNote = "";
      const waist = Number(a.waist);
      if (waist > 0 && a.sex) {
        const limit = a.sex === "female" ? 80 : 90; // cm, Asian cut-offs
        if (waist >= limit) {
          level = level === "good" ? "improve" : level;
          waistNote = ` Waist ${waist} cm is above the suggested limit (${limit} cm).`;
        }
      }
      areas.push({ id: "bmi", level, title: TITLE.bmi, summary: `BMI ${bmi}.${waistNote}`, tip });
    }

    // Activity
    if (a.activity) {
      const level = levelFrom(
        ["150-299", "300+"].includes(a.activity),
        ["75-149"].includes(a.activity)
      );
      const tip = level === "good"
        ? "Great — you meet the adult guideline of at least 150 minutes of moderate activity a week."
        : "Aim for 150 minutes of brisk activity a week (about 30 minutes on 5 days). Start with short walks.";
      areas.push({ id: "activity", level, title: TITLE.activity, summary: OPT.activity.find((x) => x[0] === a.activity)?.[1] || a.activity, tip });
    }

    // Strength
    if (a.strength) {
      const level = levelFrom(["2", "3+"].includes(a.strength), a.strength === "1");
      areas.push({
        id: "strength", level, title: TITLE.strength,
        summary: OPT.strength.find((x) => x[0] === a.strength)?.[1] || a.strength,
        tip: level === "good" ? "Strength work twice a week protects bones and muscles." : "Add simple strength work (squats, wall push-ups, resistance bands) on 2 days.",
      });
    }

    // Sitting
    if (a.sitting) {
      const level = levelFrom(["0-4", "4-6"].includes(a.sitting), a.sitting === "6-8");
      areas.push({
        id: "sitting", level, title: TITLE.sitting,
        summary: OPT.sitting.find((x) => x[0] === a.sitting)?.[1] || a.sitting,
        tip: level === "good" ? "Good job breaking up long sits." : "Stand or walk for 2–3 minutes every half hour.",
      });
    }

    // Sleep
    if (a.sleep) {
      const level = levelFrom(a.sleep === "7-8", a.sleep === "5-6" || a.sleep === "9+");
      areas.push({
        id: "sleep", level, title: TITLE.sleep,
        summary: OPT.sleep.find((x) => x[0] === a.sleep)?.[1] || a.sleep,
        tip: level === "good" ? "7–8 hours suits most adults." : "Keep a regular bedtime and reduce screens an hour before sleep.",
      });
    }

    // Rested (adds nuance to sleep)
    if (a.rested && a.sleep) {
      // already covered
    }

    // Eating
    if (a.veg || a.sweets || a.fried) {
      let score = 0;
      if (a.veg === "5+" || a.veg === "3-4") score += 2;
      else if (a.veg === "2") score += 1;
      if (a.sweets === "0" || a.sweets === "1-2") score += 1;
      if (a.fried === "0" || a.fried === "1-2") score += 1;
      const level = score >= 3 ? "good" : score >= 2 ? "improve" : "attention";
      areas.push({
        id: "eating", level, title: TITLE.eating,
        summary: `Vegetables/fruit: ${OPT.veg.find((x) => x[0] === a.veg)?.[1] || "—"}; sweets: ${OPT.sweets.find((x) => x[0] === a.sweets)?.[1] || "—"}; fried: ${OPT.fried.find((x) => x[0] === a.fried)?.[1] || "—"}`,
        tip: level === "good" ? "Solid base of plants and limited ultra-processed food." : "Add one extra vegetable portion and swap one snack for fruit or nuts.",
      });
    }

    // Tobacco
    if (a.tobacco) {
      const level = a.tobacco === "never" || a.tobacco === "former" ? "good" : a.tobacco === "sometimes" ? "improve" : "attention";
      areas.push({
        id: "tobacco", level, title: TITLE.tobacco,
        summary: OPT.tobacco.find((x) => x[0] === a.tobacco)?.[1] || a.tobacco,
        tip: level === "good" ? "Staying tobacco-free is one of the best things for your health." : "Quitting (or cutting down) is the single biggest health gift you can give yourself. Help is available.",
      });
    }

    // Alcohol
    if (a.alcohol) {
      const level = ["never", "monthly"].includes(a.alcohol) ? "good" : a.alcohol === "weekly" ? "improve" : "attention";
      areas.push({
        id: "alcohol", level, title: TITLE.alcohol,
        summary: OPT.alcohol.find((x) => x[0] === a.alcohol)?.[1] || a.alcohol,
        tip: level === "good" ? "Low or no alcohol is safest." : "Try alcohol-free days and smaller measures.",
      });
    }

    // Stress (PSS-4 style, items 1 & 4 are negative, 2 & 3 positive)
    if (Array.isArray(a.stress) && a.stress.length === 4 && a.stress.every((v) => v !== "")) {
      const s = a.stress.map(Number);
      // reverse positive items
      const score = s[0] + (4 - s[1]) + (4 - s[2]) + s[3]; // 0–16
      const level = score <= 5 ? "good" : score <= 9 ? "improve" : "attention";
      areas.push({
        id: "stress", level, title: TITLE.stress,
        summary: `Stress score ${score} / 16`,
        tip: level === "good" ? "Stress feels manageable." : "Short daily practices (breathing, a walk, talking to someone) help. If it stays high, consider professional support.",
      });
    }

    // Mood (PHQ-2)
    if (Array.isArray(a.mood) && a.mood.length === 2 && a.mood.every((v) => v !== "")) {
      const score = a.mood.map(Number).reduce((a, b) => a + b, 0); // 0–6
      const level = score <= 1 ? "good" : score <= 2 ? "improve" : "attention";
      areas.push({
        id: "mood", level, title: TITLE.mood,
        summary: `Mood score ${score} / 6`,
        tip: level === "good" ? "Mood looks steady." : "If low mood lasts more than two weeks, speaking with a doctor or counsellor is a good next step.",
      });
      if (score >= 5) soon.push("Persistent low mood or loss of interest");
    }

    const counts = { good: 0, improve: 0, attention: 0 };
    areas.forEach((ar) => { counts[ar.level] = (counts[ar.level] || 0) + 1; });

    return { areas, urgent, soon, counts };
  }

  function compare(prevAreas, curr) {
    // prevAreas is {id: level}, curr is full result
    const changes = [];
    curr.areas.forEach((a) => {
      const old = prevAreas[a.id];
      if (old && old !== a.level) {
        const better = { good: 2, improve: 1, attention: 0 };
        changes.push({ id: a.id, from: old, to: a.level, improved: better[a.level] > better[old] });
      }
    });
    return changes;
  }

  function planFrom(r) {
    // Map problem areas to Healthy Living goals / habits
    const goals = [];
    const habit_ids = [];
    let minutes = 15, level = "beginner", timing = "flexible";

    const has = (id, levels) => r.areas.some((a) => a.id === id && levels.includes(a.level));

    if (has("activity", ["improve", "attention"]) || has("sitting", ["improve", "attention"])) {
      goals.push("active");
      habit_ids.push("a1", "a2"); // walk, move more
      minutes = 20;
    }
    if (has("strength", ["improve", "attention"])) {
      goals.push("active");
      habit_ids.push("a3");
    }
    if (has("sleep", ["improve", "attention"])) {
      goals.push("sleep");
      habit_ids.push("s1", "s2");
      timing = "evening";
    }
    if (has("eating", ["improve", "attention"]) || has("bmi", ["improve", "attention"])) {
      goals.push("eating");
      habit_ids.push("e1", "e2");
    }
    if (has("stress", ["improve", "attention"]) || has("mood", ["improve", "attention"])) {
      goals.push("stress");
      habit_ids.push("m1", "m2"); // breath, meditate
    }
    if (!goals.length) {
      goals.push("overall");
      habit_ids.push("a1", "m1", "s1");
    }
    // unique
    const uniq = (arr) => [...new Set(arr)];
    return {
      goals: uniq(goals),
      minutes,
      timing,
      level,
      habit_ids: uniq(habit_ids),
    };
  }

  function summaryText(r) {
    const lines = ["My Dincharya wellness snapshot", ""];
    if (r.urgent.length) {
      lines.push("Please get help now for:");
      r.urgent.forEach((u) => lines.push("• " + u));
      lines.push("");
    }
    r.areas.forEach((a) => {
      const icon = a.level === "good" ? "✅" : a.level === "improve" ? "🟡" : "🔴";
      lines.push(`${icon} ${a.title}: ${a.summary}`);
    });
    lines.push("", "General guidance only — not medical advice.", "https://dincharya-daily.netlify.app/healthcheck");
    return lines.join("\n");
  }

  global.HealthCheck = {
    OPT, SCALE4, SCALE5, STRESS_Q, MOOD_Q, FLAGS, TITLE,
    feetInchesToCm, poundsToKg, bmiScale, assess, compare, planFrom, summaryText,
  };
})(typeof window !== "undefined" ? window : globalThis);
