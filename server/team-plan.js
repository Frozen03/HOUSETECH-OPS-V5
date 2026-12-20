// Deterministic team-day proposal. No disk, network, or clock reads.
const { eligible: isEligibleWorker } = require("./team-planner");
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

function memberSet(teams) {
  const members = new Set();
  for (const team of teams || []) for (const email of team.members || []) members.add(email);
  return members;
}

function eligibleDirectory(users, members) {
  const source = users && typeof users === "object" ? users : {};
  const rows = [];
  const seen = new Set();
  for (const key of Object.keys(source)) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const email = emailOf(key);
    if (!email || seen.has(email)) continue;
    const user = storedUser(source, email);
    if (!isEligibleWorker(user)) continue;
    seen.add(email);
    rows.push({ email, inTeam: members.has(email) });
  }
  rows.sort((a, b) => Number(source[a.email].roles.includes("CEO")) - Number(source[b.email].roles.includes("CEO")) || a.email.localeCompare(b.email));
  return rows;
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

const BLOCKED_CREW_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function readCrewOverrides(value, projects) {
  if (value === undefined) return new Map();
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new PlanError("INVALID_CREW", "crewByProject mora biti objekt.");
  }
  const keys = Object.keys(value);
  if (keys.length > 100) throw new PlanError("INVALID_CREW", "crewByProject ima preveč projektov.");
  const list = Array.isArray(projects) ? projects : [];
  const overrides = new Map();
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key) || BLOCKED_CREW_KEYS.has(key)) {
      throw new PlanError("PROJECT_NOT_FOUND", "Projekt ne obstaja.");
    }
    const project = list.find(item => item && String(item.id) === key);
    if (!project) throw new PlanError("PROJECT_NOT_FOUND", "Projekt ne obstaja.");
    if (project.locked === true) throw new PlanError("PROJECT_LOCKED", "Projekt je zaklenjen.");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    const crew = descriptor ? descriptor.value : undefined;
    if (typeof crew !== "number" || !Number.isInteger(crew) || crew < 0 || crew > 50) {
      throw new PlanError("INVALID_CREW", "crewByProject mora biti celo število od 0 do 50.");
    }
    overrides.set(String(project.id), crew);
  }
  return overrides;
}

function isOpenTodo(todo) {
  if (!todo || typeof todo !== "object" || Array.isArray(todo)) return false;
  if (todo.done === true || todo.completed === true) return false;
  const status = String(todo.status || todo.state || "").toLowerCase();
  return status !== "done" && status !== "completed";
}

function mapTodoPriority(todo) {
  const raw = String(todo && todo.priority != null ? todo.priority : "").trim().toLowerCase();
  if (raw === "visoka" || raw === "high") return "high";
  if (raw === "srednja" || raw === "medium") return "medium";
  return "low";
}

function emptyTodoCounts() {
  return { open: 0, high: 0, medium: 0, low: 0 };
}

// Only project-wide worker tasks and tasks for this specific object can become
// a note visible to everyone assigned to the visit. Keep plan-specific tasks private.
function workNote(project, objectId, todos) {
  const rank = { high: 0, medium: 1, low: 2 };
  const tasks = todos.filter(t => t.audience === "workers" && !t.planId &&
    (!t.objectId || t.objectId === objectId) && typeof t.text === "string")
    .sort((a, b) => rank[mapTodoPriority(a)] - rank[mapTodoPriority(b)] ||
      String(a.due || "9999").localeCompare(String(b.due || "9999")));
  const lines = [];
  const seen = new Set();
  for (const task of tasks) {
    const text = task.text.replace(/\s+/g, " ").trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    lines.push(text);
    if (lines.length === 4) break;
  }
  const note = lines.length > 1 ? "• " + lines.join("\n• ") :
    lines[0] || (project.name ? "Delo na projektu " + project.name : "");
  if (note.length <= 500) return note;
  const prefix = note.slice(0, 499).replace(/[\uD800-\uDBFF]$/, "");
  return prefix.replace(/\s+\S{0,35}$/, "").replace(/\s*•$/, "") + "…";
}

function reviewTodos(projects, todos) {
  const summary = Object.create(null);
  const grouped = new Map();
  const projectsById = new Map();
  for (const project of projects) {
    if (!project || project.id == null || project.locked === true || isClosed(project)) continue;
    const id = String(project.id);
    if (Object.prototype.hasOwnProperty.call(summary, id)) continue;
    summary[id] = emptyTodoCounts();
    grouped.set(id, []);
    projectsById.set(id, project);
  }
  for (const todo of Array.isArray(todos) ? todos : []) {
    if (todo && todo.audience === "accountant") continue;
    if (!isOpenTodo(todo) || todo.projectId == null) continue;
    const id = String(todo.projectId);
    const row = summary[id];
    if (!row) continue;
    const level = mapTodoPriority(todo);
    row.open += 1;
    row[level] += 1;
    grouped.get(id).push(todo);
  }
  const ordered = Object.create(null);
  for (const id of Object.keys(summary).sort((a, b) => a.localeCompare(b))) ordered[id] = summary[id];
  const objects = new Map();
  const notes = new Map();
  for (const [id, project] of projectsById) {
    const tasks = grouped.get(id);
    const chosen = urgentObjectId(project, tasks);
    if (chosen) objects.set(id, chosen);
    notes.set(id, workNote(project, chosen, tasks));
  }
  return { summary: ordered, objects, notes };
}

function urgentObjectId(project, todos) {
  const allowed = new Set();
  if (Array.isArray(project?.objects)) {
    for (const object of project.objects) {
      if (!object || object.id == null) continue;
      const id = String(object.id);
      if (id) allowed.add(id);
    }
  }
  if (!allowed.size) return null;
  const counts = new Map();
  for (const todo of todos) {
    if (typeof todo?.objectId !== "string" || !allowed.has(todo.objectId)) continue;
    const objectId = todo.objectId;
    let row = counts.get(objectId);
    if (!row) {
      row = { high: 0, medium: 0, open: 0 };
      counts.set(objectId, row);
    }
    row.open += 1;
    const level = mapTodoPriority(todo);
    if (level === "high" || level === "medium") row[level] += 1;
  }
  const ranked = [...counts.entries()].sort((a, b) =>
    b[1].high - a[1].high ||
    b[1].medium - a[1].medium ||
    b[1].open - a[1].open ||
    a[0].localeCompare(b[0])
  );
  return ranked.length ? ranked[0][0] : null;
}

function todoCounts(summary, id) {
  const row = summary && Object.prototype.hasOwnProperty.call(summary, String(id)) ? summary[String(id)] : null;
  return row || emptyTodoCounts();
}

function withTodoCounts(base, project, summary) {
  const counts = todoCounts(summary, project.id);
  if (counts.open <= 0) return base;
  return base + " Odprti ToDo: " + counts.open + " (visoka " + counts.high + ", srednja " + counts.medium + ", nizka " + counts.low + ").";
}

function proposalReason(project, stayed, summary) {
  const deadline = deadlineOf(project);
  const base = stayed
    ? "Kontinuiteta ekipe na istem projektu."
    : "Prioriteta " + priorityOf(project) + (deadline ? ", rok " + deadline : "") + ".";
  return withTodoCounts(base, project, summary);
}

function freeWorkerReason(project, summary) {
  return withTodoCounts("Prosti delavec zunaj ekipe.", project, summary);
}

function sortProjects(projects, yesterday, summary) {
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
    const aCounts = todoCounts(summary, a.id);
    const bCounts = todoCounts(summary, b.id);
    if (aCounts.high !== bCounts.high) return bCounts.high - aCounts.high;
    if (aCounts.medium !== bCounts.medium) return bCounts.medium - aCounts.medium;
    if (aCounts.open !== bCounts.open) return bCounts.open - aCounts.open;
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

// Prefer a complete linked team, then combine teams and independent workers.
// A CEO remains a reserve across all of these pools, including as a team leader.
function chooseStaff(ranked, loose, have, crew, roles, users) {
  const members = new Map();
  for (const { team, available } of ranked) {
    for (const email of available) if (!members.has(email)) members.set(email, team.id);
  }
  for (const email of loose) members.set(email, null);
  const reserves = [...members.keys()].filter(email => users[email].roles.includes("CEO"));
  const reserveSet = new Set(reserves);
  const ordinary = [...members.keys()].filter(email => !reserveSet.has(email));
  const pool = new Set(have);
  const groups = new Map();
  const meets = people => people.length >= Math.max(crew, 1) && covers(people, roles, users);
  function add(email, teamId) {
    if (pool.has(email)) return;
    pool.add(email);
    if (!groups.has(teamId)) groups.set(teamId, []);
    groups.get(teamId).push(email);
  }
  // An explicitly required role that only a CEO holds must take a staffing slot.
  const possible = heldRoles(users, have.concat(ordinary));
  for (const role of roles) {
    if (possible.has(role) || covers([...pool], [role], users)) continue;
    const candidate = reserves.find(email => users[email].roles.includes(role));
    if (candidate) add(candidate, members.get(candidate));
  }
  const teams = ranked.map(({team, available}) => ({
    id: team.id, people: available.filter(email => !reserveSet.has(email))
  })).filter(group => group.people.length);
  const single = teams.find(group => meets([...pool, ...group.people]));
  for (const group of single ? [single] : teams) {
    if (meets([...pool])) break;
    for (const email of group.people) add(email, group.id);
  }
  const outside = loose.filter(email => !reserveSet.has(email));
  for (const role of roles) {
    if (covers([...pool], [role], users)) continue;
    const candidate = outside.find(email => users[email].roles.includes(role));
    if (candidate) add(candidate, null);
  }
  for (const email of [...outside, ...reserves]) {
    if (pool.size >= Math.max(crew, 1)) break;
    add(email, members.get(email));
  }
  return { groups, pool: [...pool], reserveSet };
}

function propose(input, context) {
  const body = input || {};
  const ctx = context || {};
  const { from, to, dates } = assertRange(body.from, body.to);
  const mode = body.mode === undefined ? null : normalizeMode(body.mode);
  const keepExisting = mode === null ? parseKeep(body.keepExisting) : mode === 'merge';
  const projects = selectProjects(ctx.projects, body.projectIds);
  const crewOverrides = readCrewOverrides(body.crewByProject, ctx.projects);
  const reviewed = reviewTodos(projects, ctx.todos);
  const todoSummary = reviewed.summary;
  const teams = normalizeTeams(ctx.teams);
  const users = ctx.users && typeof ctx.users === "object" ? ctx.users : {};
  const eligible = eligibleDirectory(users, memberSet(teams));
  const leaves = leaveIndex(ctx.leaves);
  const existing = keepExisting && ctx.existingDays && typeof ctx.existingDays === "object" ? ctx.existingDays : {};
  const warnings = [];
  const warned = new Set();
  const days = {};
  const unassigned = [];
  const booked = new Set();
  const freeWorkers = {};
  let yesterday = new Map();

  function warnLeave(date, email) {
    const key = date + "|" + email;
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push({ code: "APPROVED_LEAVE", date, email, message: LEAVE_MESSAGE });
  }

  function available(email, date) {
    if (!isEligibleWorker(storedUser(users, email)) || booked.has(email + "|" + date)) return false;
    if (!onLeave(leaves, email, date)) return true;
    warnLeave(date, email);
    return false;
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
        if (!isEligibleWorker(user) || people.includes(email)) continue;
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
      if (mode !== "merge") entries.push(assignment(teamId, projectId, objectId, people, raw.note, typeof raw.reason === "string" ? raw.reason : "Obstoječi plan."));
    }

    for (const project of sortProjects(projects, yesterday, todoSummary)) {
      const projectId = String(project.id);
      const hasOverride = crewOverrides.has(projectId);
      if (hasOverride && crewOverrides.get(projectId) === 0) continue;
      const have = onProject.get(projectId) || [];
      const crew = hasOverride ? crewOverrides.get(projectId) : crewOf(project);
      const roles = rolesOf(project);
      const countOk = crew > 0 ? have.length >= crew : have.length > 0;
      if (countOk && covers(have, roles, users)) continue;
      const linked = teams.filter(team => team.projectIds.includes(projectId) && (mode === "merge" || !busyTeams.has(team.id)));
      const ranked = linked.map(team => ({ team, available: team.members.filter(email => available(email, date)) })).filter(row => row.available.length);
      ranked.sort((a, b) => {
        const aStay = yesterday.get(a.team.id) === projectId ? 1 : 0;
        const bStay = yesterday.get(b.team.id) === projectId ? 1 : 0;
        if (aStay !== bStay) return bStay - aStay;
        return a.team.id.localeCompare(b.team.id);
      });
      const loose = eligible.filter(worker => !worker.inTeam && available(worker.email, date)).map(worker => worker.email);
      const { groups, pool, reserveSet } = chooseStaff(ranked, loose, have, crew, roles, users);
      const objectId = reviewed.objects.get(projectId) || null;
      const note = reviewed.notes.get(projectId);
      const currentRoles = heldRoles(users, have);
      const need = { count: Math.max(0, Math.max(crew, 1) - have.length), roles: roles.filter(role => !currentRoles.has(role)) };
      const assignedRoles = heldRoles(users, pool);
      const roleGap = roles.filter(role => !assignedRoles.has(role)).length;
      const crewGap = Math.max(0, Math.max(crew, 1) - pool.length);
      if (roleGap || crewGap || !groups.size) {
        unassigned.push({
          date, projectId, objectId, note, need,
          missing: Math.max(1, crewGap, roleGap),
          reason: roleGap ? "Manjkajo zahtevane vloge." : "Ni dovolj proste ekipe."
        });
        continue;
      }
      for (const [teamId, people] of groups) {
        for (const email of people) booked.add(email + "|" + date);
        if (teamId) {
          busyTeams.add(teamId);
          today.set(teamId, projectId);
        }
        let reason = teamId ? proposalReason(project, yesterday.get(teamId) === projectId, todoSummary)
          : freeWorkerReason(project, todoSummary);
        if (people.some(email => reserveSet.has(email))) {
          reason += roles.includes("CEO") ? " Projekt zahteva CEO-ja." : " CEO dopolni manjkajočo zasedbo.";
        }
        entries.push({ ...assignment(teamId, projectId, objectId, people, note, reason), need });
      }
      onProject.set(projectId, pool);
    }

    freeWorkers[date] = eligible
      .filter(worker => !booked.has(worker.email + "|" + date) && !onLeave(leaves, worker.email, date))
      .map(worker => ({ email: worker.email, inTeam: worker.inTeam }));
    if (entries.length) days[date] = entries;
    yesterday = today;
  }

  warnings.sort((a, b) => a.date.localeCompare(b.date) || String(a.email).localeCompare(String(b.email)));
  return { from, to, days, unassigned, warnings, todoSummary, freeWorkers };
}

function normalizeMode(mode) {
  if (mode === undefined) return "merge";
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

function sanitizeDays(days, range, { projects, users = {}, teams, leaves }) {
  const absences = leaveIndex(leaves);
  const teamMembers = new Map(normalizeTeams(teams).map(t => [t.id, new Set(t.members)]));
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
      if (isClosed(project)) throw new PlanError("PROJECT_CLOSED", "Projekt je že zaključen.");
      const objectId = takeObjectId(project, item.objectId);
      if (!Array.isArray(item.people) || item.people.length === 0 || item.people.length > 50) throw new PlanError("INVALID_PEOPLE", "people mora biti seznam e-pošt.");
      const people = [];
      for (const raw of item.people) {
        const email = emailOf(raw);
        const user = storedUser(users, email);
        if (!email || !user) throw new PlanError("UNKNOWN_USER", "Neznan uporabnik.");
        if (user.disabled) throw new PlanError("USER_DISABLED", "Uporabnik je onemogočen.");
        if (isTvScreen(user)) throw new PlanError("TV_READ_ONLY", "TV zaslon ni delovna vloga.");
        if (!isEligibleWorker(user)) throw new PlanError("NOT_WORKER", "Oseba nima delovne vloge.");
        if (onLeave(absences, email, key)) throw new PlanError("APPROVED_LEAVE", LEAVE_MESSAGE);
        if (seen.has(email)) throw new PlanError("DUPLICATE_PERSON", "Oseba je na isti dan dodeljena dvakrat.");
        seen.add(email);
        people.push(email);
      }
      const stored = { projectId: String(project.id), people, note: takeNote(item.note) };
      const teamId = takeOptionalText(item.teamId, "INVALID_ITEM", 100);
      const reason = takeOptionalText(item.reason, "INVALID_ITEM", 500);
      if (teamId && people.some(email => !teamMembers.get(teamId)?.has(email))) {
        throw new PlanError("INVALID_TEAM", "Preveri člane ekipe.");
      }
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
  const days = sanitizeDays(source.days, range, ctx);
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
