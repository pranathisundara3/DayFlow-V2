/** Fields of an agenda record in the offline 'agenda' collection (id/updatedAt/deletedAt come from `Entity`). */
export interface AgendaFields {
  date: string; // YYYY-MM-DD
  title: string;
  time?: string; // HH:mm
  done: boolean;
}

export const AGENDA_COLLECTION = 'agenda';
