// Turns a database "bad value" error into a plain 400 answer for the person who sent it.
// Returns true when it answered; otherwise the caller handles the error as before.
const badInput = (res, error) => {
  if (!error || (error.name !== 'ValidationError' && error.name !== 'CastError')) return false;
  let message = 'Please check the details and try again.';
  if (error.name === 'ValidationError') {
    const first = Object.values(error.errors || {})[0];
    if (first?.kind === 'required') message = `Please fill in ${first.path}.`;
    else if (first?.kind === 'enum') message = `“${first.value}” is not a valid ${first.path}.`;
    else if (first?.message && first.name === 'ValidatorError') message = first.message;
    else if (first?.path) message = `Please check ${first.path}.`;
    return res.status(400).json({ status: 'error', field: first?.path, message }) && true;
  }
  return res.status(400).json({ status: 'error', field: error.path, message: error.path ? `Please check ${error.path}.` : message }) && true;
};

module.exports = { badInput };
