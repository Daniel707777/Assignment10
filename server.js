require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const {
  db, User, Tournament, Team, Player, Match, initializeDatabase
} = require('./database/setup');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) console.warn('WARNING: Set JWT_SECRET in your .env file before using the API.');

const safeUser = user => ({ id: user.id, name: user.name, email: user.email, role: user.role });

function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'A Bearer token is required.' });
  }
  try {
    req.user = jwt.verify(header.slice(7), JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token. Please log in again.' });
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    next();
  };
}

const isOrganizer = req => req.user.role === 'organizer';
async function captainOwnsTeam(req, teamId) {
  const team = await Team.findByPk(teamId);
  return team && (isOrganizer(req) || team.captainId === req.user.id) ? team : null;
}
const badRequest = (res, message) => res.status(400).json({ error: message });

app.get('/', (req, res) => res.json({
  message: 'Welcome to Volleyball Tournament Manager API',
  version: '1.0.0',
  endpoints: {
    auth: ['POST /api/register', 'POST /api/login'],
    tournaments: '/api/tournaments',
    teams: '/api/teams',
    players: '/api/teams/:teamId/players',
    matches: '/api/matches',
    nestedMatches: '/api/tournaments/:tournamentId/matches',
    health: '/health'
  }
}));
app.get('/health', (req, res) => res.json({ status: 'OK', message: 'Volleyball Tournament API is running', timestamp: new Date().toISOString() }));

// Public registration creates captain/player accounts. Organizer accounts should be created by an existing administrator or seeded locally.
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password, role = 'player' } = req.body;
    if (!name || !email || !password) return badRequest(res, 'Name, email, and password are required.');
    if (String(password).length < 8) return badRequest(res, 'Password must be at least 8 characters.');
    if (!['captain', 'player'].includes(role)) return badRequest(res, 'Public registration is limited to captain or player roles.');
    const normalizedEmail = String(email).trim().toLowerCase();
    if (await User.findOne({ where: { email: normalizedEmail } })) return badRequest(res, 'An account with this email already exists.');
    const user = await User.create({ name: String(name).trim(), email: normalizedEmail, password: await bcrypt.hash(password, 10), role });
    res.status(201).json({ message: 'Account created.', user: safeUser(user) });
  } catch (error) { res.status(500).json({ error: 'Could not register account.', details: error.message }); }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return badRequest(res, 'Email and password are required.');
    const user = await User.findOne({ where: { email: String(email).trim().toLowerCase() } });
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ error: 'Invalid email or password.' });
    const token = jwt.sign({ id: user.id, name: user.name, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
    res.json({ message: 'Login successful.', token, user: safeUser(user) });
  } catch (error) { res.status(500).json({ error: 'Could not log in.', details: error.message }); }
});

// TOURNAMENTS: anyone logged in can view; organizers manage.
app.get('/api/tournaments', requireAuth, async (req, res) => {
  const tournaments = await Tournament.findAll({ include: [{ model: Team }, { model: Match }], order: [['date', 'ASC']] });
  res.json({ total: tournaments.length, tournaments });
});
app.get('/api/tournaments/:id', requireAuth, async (req, res) => {
  const tournament = await Tournament.findByPk(req.params.id, { include: [{ model: Team, include: [{ model: Player }, { model: User, as: 'captain', attributes: ['id','name','email'] }] }, { model: Match, include: [{ model: Team, as: 'team1' }, { model: Team, as: 'team2' }] }] });
  if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
  res.json(tournament);
});
app.post('/api/tournaments', requireAuth, allowRoles('organizer'), async (req, res) => {
  try {
    const { name, location, date, format, maxTeams, status = 'open' } = req.body;
    if (!name || !location || !date || !format || !maxTeams) return badRequest(res, 'Name, location, date, format, and maxTeams are required.');
    if (!['pool_play', 'bracket'].includes(format)) return badRequest(res, 'Format must be pool_play or bracket.');
    if (!Number.isInteger(Number(maxTeams)) || Number(maxTeams) < 2) return badRequest(res, 'maxTeams must be an integer of at least 2.');
    const tournament = await Tournament.create({ name, location, date, format, maxTeams: Number(maxTeams), status });
    res.status(201).json({ message: 'Tournament created.', tournament });
  } catch (error) { res.status(400).json({ error: 'Could not create tournament.', details: error.message }); }
});
app.put('/api/tournaments/:id', requireAuth, allowRoles('organizer'), async (req, res) => {
  const tournament = await Tournament.findByPk(req.params.id);
  if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
  try {
    if (req.body.maxTeams !== undefined) {
      const count = await Team.count({ where: { tournamentId: tournament.id } });
      if (Number(req.body.maxTeams) < count) return badRequest(res, 'maxTeams cannot be lower than the current number of registered teams.');
    }
    await tournament.update(req.body);
    res.json({ message: 'Tournament updated.', tournament });
  } catch (error) { res.status(400).json({ error: 'Could not update tournament.', details: error.message }); }
});
app.delete('/api/tournaments/:id', requireAuth, allowRoles('organizer'), async (req, res) => {
  const tournament = await Tournament.findByPk(req.params.id);
  if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
  await tournament.destroy();
  res.json({ message: 'Tournament and its related teams/matches deleted.' });
});

// TEAMS
app.get('/api/teams', requireAuth, async (req, res) => {
  const where = req.user.role === 'captain' ? { captainId: req.user.id } : {};
  const teams = await Team.findAll({ where, include: [Tournament, { model: Player }, { model: User, as: 'captain', attributes: ['id','name','email'] }] });
  res.json({ total: teams.length, teams });
});
app.get('/api/teams/:id', requireAuth, async (req, res) => {
  const team = await Team.findByPk(req.params.id, { include: [Tournament, Player, { model: User, as: 'captain', attributes: ['id','name','email'] }] });
  if (!team) return res.status(404).json({ error: 'Team not found.' });
  if (req.user.role === 'captain' && team.captainId !== req.user.id) return res.status(403).json({ error: 'You can only view your own team record.' });
  res.json(team);
});
app.post('/api/teams', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  try {
    const { name, skillDivision, tournamentId } = req.body;
    if (!name || !skillDivision || !tournamentId) return badRequest(res, 'name, skillDivision, and tournamentId are required.');
    const tournament = await Tournament.findByPk(tournamentId);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    if (tournament.status !== 'open') return badRequest(res, 'Teams can only register while a tournament is open.');
    const count = await Team.count({ where: { tournamentId } });
    if (count >= tournament.maxTeams) return badRequest(res, 'This tournament is full.');
    if (await Team.findOne({ where: { tournamentId, captainId: req.user.id } })) return badRequest(res, 'You have already registered a team for this tournament.');
    const team = await Team.create({ name, skillDivision, tournamentId, captainId: req.user.id });
    res.status(201).json({ message: 'Team registered.', team });
  } catch (error) { res.status(400).json({ error: 'Could not register team.', details: error.message }); }
});
app.put('/api/teams/:id', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  const team = await captainOwnsTeam(req, req.params.id);
  if (!team) return res.status(404).json({ error: 'Team not found or you do not own it.' });
  const { name, skillDivision } = req.body;
  await team.update({ ...(name !== undefined && { name }), ...(skillDivision !== undefined && { skillDivision }) });
  res.json({ message: 'Team updated.', team });
});
app.delete('/api/teams/:id', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  const team = await captainOwnsTeam(req, req.params.id);
  if (!team) return res.status(404).json({ error: 'Team not found or you do not own it.' });
  if (!isOrganizer(req)) {
    const played = await Match.count({ where: { [require('sequelize').Op.or]: [{ team1Id: team.id }, { team2Id: team.id }] } });
    if (played) return badRequest(res, 'A team with scheduled matches cannot be deleted. Contact the organizer.');
  }
  await team.destroy();
  res.json({ message: 'Team deleted.' });
});

// PLAYERS: roster management by team captain or organizer.
app.get('/api/teams/:teamId/players', requireAuth, async (req, res) => {
  const team = await Team.findByPk(req.params.teamId);
  if (!team) return res.status(404).json({ error: 'Team not found.' });
  const players = await Player.findAll({ where: { teamId: team.id } });
  res.json({ total: players.length, players });
});
app.post('/api/teams/:teamId/players', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  const team = await captainOwnsTeam(req, req.params.teamId);
  if (!team) return res.status(404).json({ error: 'Team not found or you do not own it.' });
  const { name, position = 'other' } = req.body;
  if (!name) return badRequest(res, 'Player name is required.');
  try {
    const player = await Player.create({ name, position, teamId: team.id });
    res.status(201).json({ message: 'Player added to roster.', player });
  } catch (error) { res.status(400).json({ error: 'Could not add player.', details: error.message }); }
});
app.put('/api/teams/:teamId/players/:playerId', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  const team = await captainOwnsTeam(req, req.params.teamId);
  if (!team) return res.status(404).json({ error: 'Team not found or you do not own it.' });
  const player = await Player.findOne({ where: { id: req.params.playerId, teamId: team.id } });
  if (!player) return res.status(404).json({ error: 'Player not found on this team.' });
  await player.update({ name: req.body.name ?? player.name, position: req.body.position ?? player.position });
  res.json({ message: 'Player updated.', player });
});
app.delete('/api/teams/:teamId/players/:playerId', requireAuth, allowRoles('captain', 'organizer'), async (req, res) => {
  const team = await captainOwnsTeam(req, req.params.teamId);
  if (!team) return res.status(404).json({ error: 'Team not found or you do not own it.' });
  const player = await Player.findOne({ where: { id: req.params.playerId, teamId: team.id } });
  if (!player) return res.status(404).json({ error: 'Player not found on this team.' });
  await player.destroy();
  res.json({ message: 'Player removed from roster.' });
});

// MATCHES: authenticated users can view; only organizers schedule, edit, score, or delete.
app.get('/api/matches', requireAuth, async (req, res) => {
  const matches = await Match.findAll({ include: [Tournament, { model: Team, as: 'team1' }, { model: Team, as: 'team2' }], order: [['scheduledTime','ASC']] });
  res.json({ total: matches.length, matches });
});
app.get('/api/tournaments/:tournamentId/matches', requireAuth, async (req, res) => {
  const tournament = await Tournament.findByPk(req.params.tournamentId);
  if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
  const matches = await Match.findAll({ where: { tournamentId: tournament.id }, include: [{ model: Team, as: 'team1' }, { model: Team, as: 'team2' }], order: [['scheduledTime','ASC']] });
  res.json({ total: matches.length, matches });
});
app.post('/api/matches', requireAuth, allowRoles('organizer'), async (req, res) => {
  try {
    const { tournamentId, team1Id, team2Id, courtNumber, scheduledTime } = req.body;
    if (!tournamentId || !team1Id || !team2Id || !courtNumber || !scheduledTime) return badRequest(res, 'tournamentId, team1Id, team2Id, courtNumber, and scheduledTime are required.');
    if (String(team1Id) === String(team2Id)) return badRequest(res, 'A team cannot play against itself.');
    const tournament = await Tournament.findByPk(tournamentId);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    const [team1, team2] = await Promise.all([Team.findByPk(team1Id), Team.findByPk(team2Id)]);
    if (!team1 || !team2) return res.status(404).json({ error: 'Both teams must exist.' });
    if (team1.tournamentId !== tournament.id || team2.tournamentId !== tournament.id) return badRequest(res, 'Both teams must belong to the selected tournament.');
    const match = await Match.create({ tournamentId, team1Id, team2Id, courtNumber, scheduledTime });
    res.status(201).json({ message: 'Match scheduled.', match });
  } catch (error) { res.status(400).json({ error: 'Could not schedule match.', details: error.message }); }
});
app.put('/api/matches/:id', requireAuth, allowRoles('organizer'), async (req, res) => {
  const match = await Match.findByPk(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });
  if (match.status === 'completed' && (req.body.scheduledTime || req.body.team1Id || req.body.team2Id)) return badRequest(res, 'A completed match cannot be rescheduled or have its teams changed.');
  if (req.body.team1Id && req.body.team2Id && String(req.body.team1Id) === String(req.body.team2Id)) return badRequest(res, 'A team cannot play against itself.');
  const updates = {};
  for (const field of ['courtNumber','scheduledTime','team1Score','team2Score','status']) if (req.body[field] !== undefined) updates[field] = req.body[field];
  if (req.body.team1Id !== undefined) updates.team1Id = req.body.team1Id;
  if (req.body.team2Id !== undefined) updates.team2Id = req.body.team2Id;
  if (updates.status === 'completed' && (updates.team1Score == null || updates.team2Score == null)) return badRequest(res, 'Enter both scores before marking a match completed.');
  await match.update(updates);
  res.json({ message: 'Match updated.', match });
});
app.delete('/api/matches/:id', requireAuth, allowRoles('organizer'), async (req, res) => {
  const match = await Match.findByPk(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });
  await match.destroy();
  res.json({ message: 'Match deleted.' });
});

// Central error handler and 404.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});
app.use((req, res) => res.status(404).json({ error: `${req.method} ${req.path} is not a valid endpoint.` }));

async function start() {
  try {
    await initializeDatabase();
    app.listen(PORT, () => console.log(`Volleyball Tournament API running at http://localhost:${PORT}`));
  } catch (error) {
    console.error('Unable to start API:', error);
    process.exit(1);
  }
}
if (require.main === module) start();
module.exports = app;
