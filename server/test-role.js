// Session-only role testing. The stored account remains the authority for access.
const roles=['Owner','CEO','vodja','zaposlen','študent','sp','racunovodja','TV'];
const enabled=(env=process.env)=>env.NODE_ENV!=='production'&&env.RENDER!=='true';
const allowed=(user,env=process.env)=>enabled(env)&&!!user&&!user.disabled&&(user.roles||[]).includes('Owner');
function effective(user,role,env=process.env){
  // Old test sessions revert to the stored roles when deployed online.
  if(!enabled(env))return user.roles||[];
  if(role&&(!allowed(user,env)||!roles.includes(role)))throw new Error('INVALID_TEST_ROLE');
  return role?[role]:(user.roles||[]);
}
module.exports={roles,allowed,effective,enabled};
