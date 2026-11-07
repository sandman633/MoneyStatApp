export type FamilyRole = "owner" | "member";
export interface FamilyMember { userId: string; familyId: string; role: FamilyRole; displayName: string; email: string }
export interface FamilySummary { id: string; name: string; ownerId: string; role: FamilyRole; members: FamilyMember[] }
