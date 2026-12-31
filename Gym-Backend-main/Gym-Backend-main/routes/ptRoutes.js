const express = require('express');
const { requireFeature } = require('../utils/features');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const pt = require('../controllers/ptController');
const { protect, ownerOnly, requireAccess } = require('../middleware/auth');

router.use(protect);

router.get('/', requireAccess({ section: 'pt' }), pt.listPackages);
router.post('/', requireFeature('personalTraining'), requireAccess({ section: 'pt' }), pt.createPackage);
router.post('/:id/punch', requireFeature('personalTraining'), requireAccess({ section: 'pt' }), pt.punchSession);
router.get('/commissions', requireAccess({ sections: ['revenue', 'reports'], action: 'viewRevenue' }), pt.getCommissionSummary);
router.delete('/:id', ownerOnly, pt.deletePackage);

module.exports = router;
