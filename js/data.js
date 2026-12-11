/* SAMPLE DATA - replace with your own database / API later.
   Fares and timings are placeholders, not verified transport information. */
const PLACES = {
  Khargone: [21.8234, 75.6139],
  Indore: [22.7196, 75.8577],
  Dewas: [22.9676, 76.0534]
};

const UPDATED_TEXT = "Sample data";

// [type, name, departure (minutes after midnight), duration (minutes), fare, comfort 1-3]
function makeTrip(from, to, km, list) {
  return list.map(([type, name, depart, mins, fare, comfort], i) => ({
    id: `${from}-${to}-${i}`.toLowerCase(),
    from, to, km, type, name, depart, mins, fare, comfort
  }));
}

const khargoneTrips = [
  ["bus", "AC Bus", 495, 155, 180, 2],
  ["bus", "Non-AC Bus", 570, 155, 120, 1],
  ["bus", "Tempo Traveller", 600, 150, 220, 2],
  ["auto", "Shared Auto", 630, 210, 160, 1],
  ["cab", "Private Cab", 540, 135, 1400, 3],
  ["walk", "Walk + Auto", 660, 225, 150, 1]
];

const dewasTrips = [
  ["bus", "AC Bus", 495, 60, 80, 2],
  ["bus", "Non-AC Bus", 570, 70, 50, 1],
  ["auto", "Shared Auto", 600, 80, 70, 1],
  ["cab", "Private Cab", 540, 50, 650, 3],
  ["walk", "Walk + Auto", 630, 95, 60, 1]
];

const ROUTES = [
  ...makeTrip("Khargone", "Indore", 73, khargoneTrips),
  ...makeTrip("Indore", "Khargone", 73, khargoneTrips),
  ...makeTrip("Indore", "Dewas", 36, dewasTrips),
  ...makeTrip("Dewas", "Indore", 36, dewasTrips)
];
