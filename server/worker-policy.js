const contractor = user => (user?.roles || []).some(r => ['sp','s.p.'].includes(r));
const noLeave = user => (user?.roles || []).some(r => ['sp','s.p.','student','študent'].includes(r));
function materialPermissions(user){
 const roles=user?.roles||[],manage=roles.some(r=>['Owner','CEO','vodja'].includes(r)),move=manage||roles.some(r=>['Admin','admin','zaposlen','sp','s.p.','student','študent'].includes(r));
 return {manage,move,view:!!user};
}
function prepareJournalMaterials(body, { email, canUseOwn, companyPrice, companyLine }) {
  function normalize(m,objectId) {
    const own = m.ownership === 'own';
    if (own && !canUseOwn) throw new Error('Lastni material je na voljo sodelavcem s.p.');
    const result = { ...m, ownership:own?'own':'company', ownerEmail:own?email:'' };
    if (own) {
      result.name = String(m.name || '').trim();
      result.qty = Number(String(m.qty ?? '').replace(',','.'));
      result.price = m.price === '' || m.price == null ? null : Number(String(m.price).replace(',','.'));
      if (!result.name || !Number.isFinite(result.qty) || result.qty <= 0 || (result.price != null && (!Number.isFinite(result.price) || result.price < 0)))
        throw new Error('Lastni material potrebuje naziv, pozitivno količino in veljavno ceno.');
    } else if (companyLine) {
      return companyLine(m,objectId);
    } else if (companyPrice) {
      result.price = companyPrice(m);
    }
    return result;
  }
  const result = { ...body };
  if (Array.isArray(body.materials) && !Array.isArray(body.objectEntries)) result.materials = body.materials.map(m=>normalize(m,body.objectId));
  if (Array.isArray(body.objectEntries)) result.objectEntries = body.objectEntries.map(e => ({...e,materials:(e.materials||[]).map(m=>normalize(m,e.objectId))}));
  return result;
}
function inventoryPermission(user){const roles=user?.roles||[];return !roles.some(r=>['racunovodja','računovodja','sp','s.p.'].includes(r))&&roles.some(r=>['Owner','CEO','vodja','Admin','admin','zaposlen','student','študent'].includes(r));}
module.exports = { contractor, noLeave, prepareJournalMaterials,materialPermissions,inventoryPermission };
