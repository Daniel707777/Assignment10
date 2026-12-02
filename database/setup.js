require('dotenv').config();
const path = require('path');
const { Sequelize, DataTypes } = require('sequelize');

const db = new Sequelize({
  dialect: 'sqlite',
  storage: path.join(__dirname, '..', process.env.DB_NAME || 'volleyball.db'),
  logging: process.env.NODE_ENV === 'development' ? false : false
});

const User = db.define('User', {
  name: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING, allowNull: false, unique: true, validate: { isEmail: true } },
  password: { type: DataTypes.STRING, allowNull: false },
  role: { type: DataTypes.ENUM('organizer', 'captain', 'player'), allowNull: false, defaultValue: 'player' }
});

const Tournament = db.define('Tournament', {
  name: { type: DataTypes.STRING, allowNull: false },
  location: { type: DataTypes.STRING, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  format: { type: DataTypes.ENUM('pool_play', 'bracket'), allowNull: false },
  maxTeams: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 2 } },
  status: { type: DataTypes.ENUM('open', 'in_progress', 'completed'), defaultValue: 'open', allowNull: false }
});

const Team = db.define('Team', {
  name: { type: DataTypes.STRING, allowNull: false },
  skillDivision: { type: DataTypes.STRING, allowNull: false }
});

const Player = db.define('Player', {
  name: { type: DataTypes.STRING, allowNull: false },
  position: { type: DataTypes.ENUM('setter', 'outside_hitter', 'middle_blocker', 'opposite', 'libero', 'defensive_specialist', 'other'), allowNull: false, defaultValue: 'other' }
});

const Match = db.define('Match', {
  courtNumber: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 1 } },
  scheduledTime: { type: DataTypes.DATE, allowNull: false },
  team1Score: { type: DataTypes.INTEGER, allowNull: true, validate: { min: 0 } },
  team2Score: { type: DataTypes.INTEGER, allowNull: true, validate: { min: 0 } },
  status: { type: DataTypes.ENUM('scheduled', 'in_progress', 'completed'), defaultValue: 'scheduled', allowNull: false }
});

User.hasMany(Team, { foreignKey: { name: 'captainId', allowNull: false }, as: 'captainedTeams' });
Team.belongsTo(User, { foreignKey: 'captainId', as: 'captain' });
Tournament.hasMany(Team, { foreignKey: { name: 'tournamentId', allowNull: false }, onDelete: 'CASCADE' });
Team.belongsTo(Tournament, { foreignKey: 'tournamentId' });
Team.hasMany(Player, { foreignKey: { name: 'teamId', allowNull: false }, onDelete: 'CASCADE' });
Player.belongsTo(Team, { foreignKey: 'teamId' });
Tournament.hasMany(Match, { foreignKey: { name: 'tournamentId', allowNull: false }, onDelete: 'CASCADE' });
Match.belongsTo(Tournament, { foreignKey: 'tournamentId' });
Team.hasMany(Match, { foreignKey: 'team1Id', as: 'homeMatches' });
Team.hasMany(Match, { foreignKey: 'team2Id', as: 'awayMatches' });
Match.belongsTo(Team, { foreignKey: 'team1Id', as: 'team1' });
Match.belongsTo(Team, { foreignKey: 'team2Id', as: 'team2' });

async function initializeDatabase() {
  await db.authenticate();
  await db.sync();
  console.log('Volleyball database is ready.');
}

if (require.main === module) {
  initializeDatabase().catch(error => { console.error(error); process.exit(1); });
}

module.exports = { db, User, Tournament, Team, Player, Match, initializeDatabase };
