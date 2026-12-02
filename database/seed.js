require('dotenv').config();
const bcrypt = require('bcryptjs');
const { db, User, Tournament, Team, Player, Match } = require('./setup');

async function seed() {
  await db.sync({ force: true });
  const password = await bcrypt.hash('password123', 10);
  const [organizer, captainA, captainB] = await Promise.all([
    User.create({ name: 'Tournament Organizer', email: 'organizer@example.com', password, role: 'organizer' }),
    User.create({ name: 'Alex Captain', email: 'alex@example.com', password, role: 'captain' }),
    User.create({ name: 'Jordan Captain', email: 'jordan@example.com', password, role: 'captain' })
  ]);
  const tournament = await Tournament.create({
    name: 'Summer Volleyball Open', location: 'Community Sports Center',
    date: '2027-06-12', format: 'pool_play', maxTeams: 8, status: 'open'
  });
  const teamA = await Team.create({ name: 'Net Ninjas', skillDivision: 'Intermediate', tournamentId: tournament.id, captainId: captainA.id });
  const teamB = await Team.create({ name: 'Block Party', skillDivision: 'Intermediate', tournamentId: tournament.id, captainId: captainB.id });
  await Player.bulkCreate([
    { name: 'Alex Captain', position: 'setter', teamId: teamA.id },
    { name: 'Sam Lee', position: 'outside_hitter', teamId: teamA.id },
    { name: 'Jordan Captain', position: 'libero', teamId: teamB.id },
    { name: 'Taylor Kim', position: 'middle_blocker', teamId: teamB.id }
  ]);
  await Match.create({
    tournamentId: tournament.id, team1Id: teamA.id, team2Id: teamB.id,
    courtNumber: 1, scheduledTime: new Date('2027-06-12T10:00:00')
  });
  console.log('Seed complete. Test accounts use password: password123');
  console.log('Organizer: organizer@example.com | Captain: alex@example.com | Captain: jordan@example.com');
  await db.close();
}
seed().catch(error => { console.error(error); process.exit(1); });
