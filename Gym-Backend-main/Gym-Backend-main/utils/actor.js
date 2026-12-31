const mongoose = require('mongoose');

/**
 * Who did a money action: the signed-in staff member's id and name (as at that moment), for
 * receivedBy / recordedBy / confirmedBy / deletedBy. Undefined when no staff is signed in.
 */
const actorOf = (req) => {
  const id = req && req.user && req.user.id;
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) return undefined;
  return { id: new mongoose.Types.ObjectId(String(id)), name: String(req.user.name || '').slice(0, 80) };
};

/** Schema shape for an actor (optional; old records have none) */
const actorSchema = {
  id: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
  name: String
};

module.exports = { actorOf, actorSchema };
