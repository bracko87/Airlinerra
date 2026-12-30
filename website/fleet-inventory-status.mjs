// Historical leased tails remain readable but never count as a current fleet asset.
export const isReturnedAircraft = aircraft => aircraft?.fleetStatus === 'returned_to_lessor';
export function fleetInventorySummary(fleet) {
 const rows=Array.isArray(fleet)?fleet:[];
 const current=rows.filter(a=>!isReturnedAircraft(a));
 return {owned:current.filter(a=>a?.ownershipType==='owned').length,
  leased:current.filter(a=>a?.ownershipType==='leased').length,
  current:current.length,returned:rows.length-current.length};
}
export function selectableOperationalAircraft(aircraft) {
 return typeof aircraft?.id==='string' && Number.isSafeInteger(aircraft.configurationId) &&
  aircraft.configurationId>0 && !isReturnedAircraft(aircraft);
}
