"use strict";
// Knowledge is advisory; only approved, effective structured rules may drive calculations.
function createRegistry(entries = []) {
  const records = entries.map(e => {
    if (!e.id || !e.jurisdiction || !e.topic || !e.source || !e.validFrom) throw new Error("Incomplete legal record");
    return Object.freeze({...e});
  });
  function find({jurisdiction, topic, date, approvedOnly = true}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Effective date required");
    return records.filter(e => (e.jurisdiction === jurisdiction || e.jurisdiction === "GLOBAL" || (e.jurisdiction === "EU" && jurisdiction === "SI")) && (!topic || e.topic === topic) && e.validFrom <= date && (!e.validUntil || date <= e.validUntil) && (!approvedOnly || e.status === "approved"));
  }
  return Object.freeze({find});
}
module.exports = {createRegistry};
