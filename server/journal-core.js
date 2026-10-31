// One job owns the project hours; object entries contain only work and materials.
function journalFields(body, projects, { allowHistoricalProject = false } = {}) {
  if (body.objectEntries === undefined) return {
    objectId: String(body.objectId || ''), activity: String(body.activity || '').trim(),
    materials: Array.isArray(body.materials) ? body.materials : []
  };
  if (!Array.isArray(body.objectEntries) || !body.objectEntries.length)
    throw new Error('Vnesi aktivnost za vsaj en objekt.');
  const project = projects.find(p => p.id === body.projectId);
  if (!project && !allowHistoricalProject) throw new Error('Projekt ne obstaja.');
  const seen = new Set();
  const objectEntries = body.objectEntries.map(e => {
    const objectId = String(e?.objectId || '');
    const activity = String(e?.activity || '').trim();
    if (!activity) throw new Error('Vnesi aktivnost za vsak objekt.');
    if (seen.has(objectId)) throw new Error('Objekt je v dnevniku podvojen.');
    seen.add(objectId);
    // Retain deleted object references when editing historical journals.
    const objectName = (project?.objects || []).find(o => String(o.id) === objectId)?.name || String(e.objectName || (objectId ? 'Objekt' : 'Brez objekta'));
    return { objectId, objectName, activity, materials: Array.isArray(e.materials) ? e.materials : [] };
  });
  return {
    objectEntries,
    objectId: objectEntries.length === 1 ? objectEntries[0].objectId : '',
    activity: objectEntries.map(e => `${e.objectName}:\n${e.activity}`).join('\n\n'),
    materials: objectEntries.flatMap(e => e.materials.map(m => ({...m, objectId:e.objectId})))
  };
}
module.exports = { journalFields };
