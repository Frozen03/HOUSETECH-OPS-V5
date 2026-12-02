// Session-only role testing. The stored account remains the authority for access.
const roles=['Owner','CEO','vodja','zaposlen','študent','sp','racunovodja','TV','TV zaslon'];
const enabled=(env=process.env)=>env.NODE_ENV!=='production'&&env.RENDER!=='true';
const allowed=(user,env=process.env)=>enabled(env)&&!!user&&!user.disabled&&(user.roles||[]).includes('Owner');
function canonical(role){return typeof role==='string'&&role.trim().toLowerCase()==='tv zaslon'?'TV zaslon':role;}
function effective(user,role,env=process.env){
  // Old test sessions revert to the stored roles when deployed online.
  if(!enabled(env))return user.roles||[];
  const chosen=canonical(role);
  if(role&&(!allowed(user,env)||!roles.includes(chosen)))throw new Error('INVALID_TEST_ROLE');
  return role?[chosen]:(user.roles||[]);
}
module.exports={roles,allowed,effective,enabled,canonical};
