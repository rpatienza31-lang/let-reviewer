// Shared by server pages and the client exam: where an unfinished exam is kept on the device.
export const mockStorageKey = (userId: string, areaId: string) => `let:mock:${userId}:${areaId}`;
