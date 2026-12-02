// Deterministic team-day proposal. No disk, network, or clock reads.
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const PLAN_ROLES = Object.freeze(["Owner", "CEO", "vodja", "zaposlen", "zaposleni", "student", "študent", "sp", "s.p."]);
const ROLE_SET = new Set(PLAN_ROLES);
const LEAVE_MESSAGE = "Odsoten (odobren dopust)";

class PlanError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "PlanError";
    this.code = code;
    this.status = 400;
  }
}

function isIsoDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function monthKey(value) {
  if (!isIsoDate(value)) throw new PlanError("INVALID_DATE", "Neveljaven datum.");
  return value.slice(0, 7);
}

function addDays(iso, amount) {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return date.getUTCFullYear() + "-" + mm + "-" + dd;
}

function eachDate(from, to) {
  const dates = [];
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) return dates;
  let cursor = from;
  while (cursor <= to && dates.length <= 31) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return dates;
}

function assertRange(from, to) {
  if (!isIsoDate(from) || !isIsoDate(to)) throw new PlanError("INVALID_RANGE", "from in to morata biti veljavna datuma YYYY-MM-DD.");
  if (from > to) throw new PlanError("INVALID_RANGE", "from ne sme biti za to.");
  const dates = eachDate(from, to);
  if (dates.length > 31) throw new PlanError("INVALID_RANGE", "Obdobje je lahko največ 31 dni.");
  return { from, to, dates };
}

function isClosed(project) {
  const status = String(project?.status || project?.state || "").toLowerCase();
  return !!(project?.completed || project?.done || status === "done" || status === "completed" || status === "zaključen");
}

function priorityOf(project) {
  return project?.priority === 1 || project?.priority === 2 || project?.priority === 3 ? project.priority : 2;
}

function deadlineOf(project) {
  return isIsoDate(project?.deadline) ? project.deadline : null;
}

function crewOf(project) {
  const crew = project?.requiredCrew;
  return Number.isInteger(crew) && crew >= 0 && crew <= 50 ? crew : 0;
}

function rolesOf(project) {
  if (!Array.isArray(project?.requiredRoles)) return [];
  return project.requiredRoles.filter(role => typeof role === "string" && ROLE_SET.has(role)).slice(0, 10);
}

function emailOf(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

function emailsOf(item) {
  if (!Array.isArray(item?.people)) return [];
  const out = [];
  for (const value of item.people) {
    const email = emailOf(value);
    if (email) out.push(email);
  }
  return out;
}

function storedUser(users, email) {
  if (!email || !users || typeof users !== "object") return null;
  if (!Object.prototype.hasOwnProperty.call(users, email)) return null;
  const user = users[email];
  return user && typeof user === "object" ? user : null;
}

function isTvScreen(user) {
  const roles = Array.isArray(user?.roles) ? user.roles.filter(role => typeof role === "string" && role.trim()) : [];
  return roles.length === 1 && roles[0].trim().toLowerCase() === "tv zaslon";
}

function heldRoles(users, people) {
  const held = new Set();
  for (const email of people) {
    const roles = storedUser(users, email)?.roles;
    if (!Array.isArray(roles)) continue;
    for (const role of roles) if (typeof role === "string") held.add(role);
  }
  return held;
}

function covers(people, roles, users) {
  if (!roles.length) return true;
  const held = heldRoles(users, people);
  return roles.every(role => held.has(role));
}

function takePlanning(body) {
  const source = body && typeof body === "object" ? body : {};
  const out = {};
  if (Object.prototype.hasOwnProperty.call(source, "priority")) {
    const priority = source.priority;
    if (priority !== 1 && priority !== 2 && priority !== 3) throw new PlanError("INVALID_PRIORITY", "priority mora biti 1, 2 ali 3.");
    out.priority = priority;
  }
  if (Object.prototype.hasOwnProperty.call(source, "deadline")) {
    const deadline = source.deadline;
    if (deadline === null || deadline === "") out.deadline = null;
    else if (typeof deadline === "string" && isIsoDate(deadline)) out.deadline = deadline;
    else throw new PlanError("INVALID_DEADLINE", "deadline mora biti YYYY-MM-DD.");
  }
  if (Object.prototype.hasOwnProperty.call(source, "requiredCrew")) {
    const crew = source.requiredCrew;
    if (typeof crew !== "number" || !Number.isInteger(crew) || crew < 0 || crew > 50) throw new PlanError("INVALID_CREW", "requiredCrew mora biti celo število od 0 do 50.");
    out.requiredCrew = crew;
  }
  if (Object.prototype.hasOwnProperty.call(source, "requiredRoles")) {
    const roles = source.requiredRoles;
    if (!Array.isArray(roles) || roles.length > 10 || roles.some(role => typeof role !== "string" || !ROLE_SET.has(role))) {
      throw new PlanError("INVALID_ROLES", "requiredRoles vsebuje neveljavno vlogo.");
    }
    out.requiredRoles = roles.slice();
  }
  return out;
}

function selectProjects(projects, projectIds) {
  const list = Array.isArray(projects) ? projects.filter(project => project && project.id != null) : [];
  if (projectIds === undefined) return list.filter(project => project.locked !== true && !isClosed(project));
  if (!Array.isArray(projectIds) || projectIds.length > 100 || projectIds.some(id => typeof id !== "string" || !id.trim() || id.length > 200)) {
    throw new PlanError("INVALID_PROJECT_IDS", "projectIds mora biti seznam največ 100 ID-jev.");
  }
  const chosen = [];
  const seen = new Set();
  for (const id of projectIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const project = list.find(item => String(item.id) === id);
    if (!project) throw new PlanError("PROJECT_NOT_FOUND", "Projekt ne obstaja.");
    if (project.locked === true) throw new PlanError("PROJECT_LOCKED", "Projekt je zaklenjen.");
    if (!isClosed(project)) chosen.push(project);
  }
  return chosen;
}

function normalizeTeams(teams) {
  if (!Array.isArray(teams)) return [];
  return teams.map(team => {
    const members = new Set();
    for (const value of [...(Array.isArray(team?.members) ? team.members : []), team?.leaderEmail]) {
      const email = emailOf(value);
      if (email) members.add(email);
    }
    return {
      id: typeof team?.id === "string" ? team.id : "",
      projectIds: Array.isArray(team?.projectIds) ? team.projectIds.map(id => String(id)) : [],
      members: [...members].sort()
    };
  }).filter(team => team.id);
}

function leaveIndex(leaves) {
  const index = new Map();
  for (const leave of leaves || []) {
    if (!leave || leave.status !== "approved") continue;
    const email = emailOf(leave.email);
    const from = leave.from;
    const to = leave.to || leave.from;
    if (!email || !isIsoDate(from) || !isIsoDate(to) || from > to) continue;
    if (!index.has(email)) index.set(email, []);
    index.get(email).push({ from, to });
  }
  return index;
}

function onLeave(index, email, date) {
  return (index.get(email) || []).some(range => date >= range.from && date <= range.to);
}

function parseKeep(value) {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new PlanError("INVALID_PLAN", "keepExisting mora biti true ali false.");
  return value;
}

function sortProjects(projects, yesterday) {
  const continued = new Set(yesterday.values());
  return [...projects].sort((a, b) => {
    const byPriority = priorityOf(b) - priorityOf(a);
    if (byPriority) return byPriority;
    const left = deadlineOf(a);
    const right = deadlineOf(b);
    if (left !== right) {
      if (left === null) return 1;
      if (right === null) return -1;
      return left < right ? -1 : 1;
    }
    const aContinued = continued.has(String(a.id)) ? 0 : 1;
    const bContinued = continued.has(String(b.id)) ? 0 : 1;
    if (aContinued !== bContinued) return aContinued - bContinued;
    return String(a.id).localeCompare(String(b.id));
  });
}

function assignment(teamId, projectId, objectId, people, note, reason) {
  return {
    teamId: teamId || null,
    projectId: String(projectId),
    objectId: typeof objectId === "string" && objectId ? objectId : null,
    people: people.slice(),
    note: typeof note === "string" ? note.slice(0, 500) : "",
    reason: typeof reason === "string" && reason ? reason.slice(0, 500) : "Obstoječi plan."
  };
}

function propose(input, context) {
  const body = input || {};
  const ctx = context || {};
  const { from, to, dates } = assertRange(body.from, body.to);
  const keepExisting = parseKeep(body.keepExisting);
  const projects = selectProjects(ctx.projects, body.projectIds);
  const teams = normalizeTeams(ctx.teams);
  const users = ctx.users && typeof ctx.users === "object" ? ctx.users : {};
  const leaves = leaveIndex(ctx.leaves);
  const existing = keepExisting && ctx.existingDays && typeof ctx.existingDays === "object" ? ctx.existingDays : {};
  const warnings = [];
  const warned = new Set();
  const days = {};
  const unassigned = [];
  const booked = new Set();
  let yesterday = new Map();

  function warnLeave(date, email) {
    const key = date + "|" + email;
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push({ code: "APPROVED_LEAVE", date, email, message: LEAVE_MESSAGE });
  }

  function freeMembers(team, date) {
    const available = [];
    for (const email of team.members) {
      const user = storedUser(users, email);
      if (!user || user.disabled || isTvScreen(user)) continue;
      if (booked.has(email + "|" + date)) continue;
      if (onLeave(leaves, email, date)) {
        warnLeave(date, email);
        continue;
      }
      available.push(email);
    }
    return available;
  }

  for (const date of dates) {
    const entries = [];
    const onProject = new Map();
    const busyTeams = new Set();
    const today = new Map();
    const rawItems = Array.isArray(existing[date]) ? existing[date] : [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") continue;
      const project = (Array.isArray(ctx.projects) ? ctx.projects : []).find(item => item && String(item.id) === String(raw.projectId));
      const people = [];
      for (const email of emailsOf(raw)) {
        if (booked.has(email + "|" + date)) continue;
        const user = storedUser(users, email);
        if (!user || user.disabled || isTvScreen(user)) continue;
        if (onLeave(leaves, email, date)) {
          warnLeave(date, email);
          continue;
        }
        people.push(email);
      }
      if (!project || project.locked === true || isClosed(project)) {
        for (const email of people) booked.add(email + "|" + date);
        continue;
      }
      if (!people.length) continue;
      for (const email of people) booked.add(email + "|" + date);
      const teamId = typeof raw.teamId === "string" && raw.teamId ? raw.teamId : (teams.find(team => people.every(email => team.members.includes(email)))?.id || null);
      if (teamId) {
        busyTeams.add(teamId);
        today.set(teamId, String(project.id));
      }
      const projectId = String(project.id);
      if (!onProject.has(projectId)) onProject.set(projectId, []);
      onProject.get(projectId).push(...people);
      const objectId = typeof raw.objectId === "string" ? raw.objectId : null;
      entries.push(assignment(teamId, projectId, objectId, people, raw.note, typeof raw.reason === "string" ? raw.reason : "Obstoječi plan."));
    }

    for (const project of sortProjects(projects, yesterday)) {
      const projectId = String(project.id);
      const have = onProject.get(projectId) || [];
      const crew = crewOf(project);
      const roles = rolesOf(project);
      const countOk = crew > 0 ? have.length >= crew : have.length > 0;
      if (countOk && covers(have, roles, users)) continue;
      const linked = teams.filter(team => team.projectIds.includes(projectId) && !busyTeams.has(team.id));
      const ranked = linked.map(team => ({ team, available: freeMembers(team, date).filter(email => !have.includes(email)) })).filter(row => row.available.length);
      ranked.sort((a, b) => {
        const aStay = yesterday.get(a.team.id) === projectId ? 1 : 0;
        const bStay = yesterday.get(b.team.id) === projectId ? 1 : 0;
        if (aStay !== bStay) return bStay - aStay;
        return a.team.id.localeCompare(b.team.id);
      });
      const fits = row => {
        const pool = have.concat(row.available);
        const crewOk = crew > 0 ? pool.length >= crew : pool.length > 0;
        return crewOk && covers(pool, roles, users);
      };
      let bundle = [];
      const single = ranked.find(fits);
      if (single) bundle = [single];
      else {
        let pool = have.slice();
        for (const row of ranked) {
          bundle.push(row);
          pool = pool.concat(row.available);
          const crewOk = crew > 0 ? pool.length >= crew : pool.length > 0;
          if (crewOk && covers(pool, roles, users)) break;
        }
      }
      let pool = have.slice();
      for (const row of bundle) pool = pool.concat(row.available);
      const crewOk = crew > 0 ? pool.length >= crew : pool.length > 0;
      const rolesOk = covers(pool, roles, users);
      if (!bundle.length || !crewOk || !rolesOk) {
        const roleGap = roles.filter(role => !heldRoles(users, pool).has(role)).length;
        const crewGap = Math.max(0, (crew > 0 ? crew : 1) - pool.length);
        unassigned.push({
          date,
          projectId,
          missing: Math.max(1, rolesOk ? crewGap : Math.max(crewGap, roleGap)),
          reason: !rolesOk ? "Manjkajo zahtevane vloge." : "Ni dovolj proste ekipe."
        });
        continue;
      }
      for (const row of bundle) {
        for (const email of row.available) booked.add(email + "|" + date);
        busyTeams.add(row.team.id);
        today.set(row.team.id, projectId);
        const stayed = yesterday.get(row.team.id) === projectId;
        const deadline = deadlineOf(project);
        const reason = stayed ? "Kontinuiteta ekipe na istem projektu." : "Prioriteta " + priorityOf(project) + (deadline ? ", rok " + deadline : "") + ".";
        entries.push(assignment(row.team.id, projectId, null, row.available, "Plan ekip", reason));
        if (!onProject.has(projectId)) onProject.set(projectId, []);
        onProject.get(projectId).push(...row.available);
      }
    }

    if (entries.length) days[date] = entries;
    yesterday = today;
  }

  warnings.sort((a, b) => a.date.localeCompare(b.date) || String(a.email).localeCompare(String(b.email)));
  return { from, to, days, unassigned, warnings };
}

function normalizeMode(mode) {
  if (mode === undefined) return "replace-range";
  if (mode === "replace-range" || mode === "merge") return mode;
  throw new PlanError("INVALID_MODE", "mode mora biti replace-range ali merge.");
}

function findProject(projects, id) {
  if (typeof id !== "string" || !id) return null;
  return (Array.isArray(projects) ? projects : []).find(project => project && String(project.id) === id) || null;
}

function takeObjectId(project, value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new PlanError("INVALID_OBJECT", "objectId mora biti besedilo.");
  const objectId = value.trim();
  if (!objectId || objectId.length > 100) throw new PlanError("INVALID_OBJECT", "objectId je neveljaven.");
  const objects = Array.isArray(project.objects) ? project.objects : [];
  if (!objects.some(object => object && String(object.id) === objectId)) throw new PlanError("OBJECT_NOT_IN_PROJECT", "objectId ne pripada projektu.");
  return objectId;
}

function takeNote(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new PlanError("INVALID_NOTE", "note mora biti besedilo.");
  const note = value.trim();
  if (note.length > 500) throw new PlanError("INVALID_NOTE", "note je predolg.");
  return note;
}

function takeOptionalText(value, code, max) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new PlanError(code, "Neveljavno besedilo.");
  const text = value.trim();
  if (!text) return "";
  if (text.length > max) throw new PlanError(code, "Neveljavno besedilo.");
  return text;
}

function sanitizeDays(days, range, projects, users) {
  if (!days || typeof days !== "object" || Array.isArray(days)) throw new PlanError("INVALID_DAYS", "days mora biti objekt datumov.");
  const clean = {};
  let total = 0;
  for (const key of Object.keys(days)) {
    if (!DATE_RE.test(key) || !isIsoDate(key) || key < range.from || key > range.to) throw new PlanError("INVALID_DATE", "Datum je neveljaven ali zunaj obdobja.");
    const items = days[key];
    if (!Array.isArray(items)) throw new PlanError("INVALID_DAYS", "Dan mora biti seznam postavk.");
    total += items.length;
    if (total > 500) throw new PlanError("TOO_MANY_ITEMS", "Največ 500 postavk.");
    const seen = new Set();
    clean[key] = items.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new PlanError("INVALID_ITEM", "Postavka plana je neveljavna.");
      const project = findProject(projects, item.projectId);
      if (!project) throw new PlanError("PROJECT_NOT_FOUND", "Projekt ne obstaja.");
      if (project.locked === true) throw new PlanError("PROJECT_LOCKED", "Projekt je zaklenjen.");
      const objectId = takeObjectId(project, item.objectId);
      if (!Array.isArray(item.people) || item.people.length === 0 || item.people.length > 50) throw new PlanError("INVALID_PEOPLE", "people mora biti seznam e-pošt.");
      const people = [];
      for (const raw of item.people) {
        const email = emailOf(raw);
        const user = storedUser(users, email);
        if (!email || !user) throw new PlanError("UNKNOWN_USER", "Neznan uporabnik.");
        if (user.disabled) throw new PlanError("USER_DISABLED", "Uporabnik je onemogočen.");
        if (isTvScreen(user)) throw new PlanError("TV_READ_ONLY", "TV zaslon ni delovna vloga.");
        if (seen.has(email)) throw new PlanError("DUPLICATE_PERSON", "Oseba je na isti dan dodeljena dvakrat.");
        seen.add(email);
        people.push(email);
      }
      const stored = { projectId: String(project.id), people, note: takeNote(item.note) };
      const teamId = takeOptionalText(item.teamId, "INVALID_ITEM", 100);
      const reason = takeOptionalText(item.reason, "INVALID_ITEM", 500);
      if (teamId) stored.teamId = teamId;
      if (objectId) stored.objectId = objectId;
      if (reason) stored.reason = reason;
      return stored;
    });
  }
  return clean;
}

function assertMerge(days, existing) {
  for (const [date, items] of Object.entries(days)) {
    const taken = new Set();
    const prior = existing && Array.isArray(existing[date]) ? existing[date] : [];
    for (const item of prior) for (const email of emailsOf(item)) taken.add(email);
    for (const item of items) {
      for (const email of item.people) {
        if (taken.has(email)) throw new PlanError("DUPLICATE_PERSON", "Oseba je na isti dan že v planu.");
      }
    }
  }
}

function buildApply(body, context) {
  const source = body || {};
  const ctx = context || {};
  const range = assertRange(source.from, source.to);
  const mode = normalizeMode(source.mode);
  const days = sanitizeDays(source.days, range, ctx.projects, ctx.users || {});
  if (mode === "merge") assertMerge(days, typeof ctx.loadExisting === "function" ? ctx.loadExisting(range.from, range.to) : {});
  return { from: range.from, to: range.to, dates: range.dates, mode, days };
}

module.exports = {
  PlanError,
  PLAN_ROLES,
  LEAVE_MESSAGE,
  isIsoDate,
  monthKey,
  eachDate,
  assertRange,
  takePlanning,
  propose,
  buildApply
};
