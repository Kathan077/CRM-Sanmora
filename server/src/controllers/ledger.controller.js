const Ledger = require('../models/Ledger.model');

// @desc    Get all ledger accounts
// @route   GET /api/ledger
// @access  Private
exports.getAllLedgerAccounts = async (req, res) => {
  try {
    const ledgers = await Ledger.find().lean();
    // Return both dictionary map and array for seamless client compatibility
    const storeMap = {};
    for (const item of ledgers) {
      storeMap[item.clientId] = {
        ...item,
        id: String(item._id)
      };
    }

    res.status(200).json({
      success: true,
      count: ledgers.length,
      data: storeMap
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch ledger accounts',
      error: error.message
    });
  }
};

// @desc    Get single ledger account by client ID
// @route   GET /api/ledger/:clientId
// @access  Private
exports.getLedgerByClientId = async (req, res) => {
  try {
    const { clientId } = req.params;
    const ledger = await Ledger.findOne({ clientId }).lean();

    if (!ledger) {
      return res.status(200).json({
        success: true,
        data: null
      });
    }

    res.status(200).json({
      success: true,
      data: { ...ledger, id: String(ledger._id) }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch ledger account',
      error: error.message
    });
  }
};

// @desc    Upsert ledger account by client ID
// @route   POST /api/ledger/:clientId
// @access  Private
exports.saveLedgerAccount = async (req, res) => {
  try {
    const { clientId } = req.params;
    const accountData = req.body;
    const creatorName = req.user?.name || req.user?.username || 'Staff';
    const creatorId = String(req.user?._id || req.user?.id || '');

    let ledger = await Ledger.findOne({ clientId });

    if (!ledger) {
      const initialInstalments = Array.isArray(accountData.instalments)
        ? accountData.instalments
        : (accountData.advanceInstalment && Number(accountData.advanceInstalment.amount) > 0
          ? [accountData.advanceInstalment]
          : []);

      ledger = await Ledger.create({
        clientId,
        projectName: accountData.projectName || 'Project Development',
        agreedProjectCost: Number(accountData.agreedProjectCost) || 0,
        contractDate: accountData.contractDate || '',
        lastDealSyncedAt: accountData.lastDealSyncedAt || '',
        instalments: initialInstalments,
        createdBy: creatorName,
        createdById: creatorId
      });
    } else if (accountData._syncDealMode === true) {
      // Non-destructive live-DB merge: preserve all existing instalments & prior contract entries
      if ((!ledger.projectName || ledger.projectName === 'Project Development') && accountData.projectName) {
        ledger.projectName = accountData.projectName;
      }
      if (accountData._allowCostUpdate === true && Number(accountData.agreedProjectCost) > 0) {
        ledger.agreedProjectCost = Number(accountData.agreedProjectCost) || 0;
      } else if ((!ledger.agreedProjectCost || Number(ledger.agreedProjectCost) === 0) && Number(accountData.agreedProjectCost) > 0) {
        ledger.agreedProjectCost = Number(accountData.agreedProjectCost) || 0;
      }
      if (!ledger.contractDate && accountData.contractDate) {
        ledger.contractDate = accountData.contractDate;
      }
      if (accountData.lastDealSyncedAt) {
        ledger.lastDealSyncedAt = accountData.lastDealSyncedAt;
      }
      if (accountData.advanceInstalment) {
        const adv = accountData.advanceInstalment;
        const advAmt = Number(adv.amount) || 0;
        if (accountData._replaceSingleAdvance === true && ledger.instalments.length === 1) {
          if (advAmt > 0) {
            ledger.instalments[0].amount = advAmt;
            if (adv.paymentMethod) ledger.instalments[0].paymentMethod = adv.paymentMethod;
          } else {
            ledger.instalments = [];
          }
        } else if (advAmt > 0 && accountData._skipInstalmentAppend !== true) {
          const alreadyExists = ledger.instalments.some(
            (i) => (adv.sourceHistId && i.sourceHistId === adv.sourceHistId) || (adv.id && i.id === adv.id)
          );
          if (!alreadyExists) {
            ledger.instalments.push(adv);
          }
        }
      }
      await ledger.save();
    } else {
      if (accountData.projectName !== undefined) ledger.projectName = accountData.projectName;
      if (accountData.agreedProjectCost !== undefined) ledger.agreedProjectCost = Number(accountData.agreedProjectCost) || 0;
      if (accountData.contractDate !== undefined) ledger.contractDate = accountData.contractDate;
      if (accountData.lastDealSyncedAt !== undefined) ledger.lastDealSyncedAt = accountData.lastDealSyncedAt;
      if (Array.isArray(accountData.instalments)) {
        ledger.instalments = accountData.instalments;
      }
      await ledger.save();
    }

    const obj = ledger.toObject();
    res.status(200).json({
      success: true,
      data: { ...obj, id: String(obj._id) }
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: 'Failed to save ledger account',
      error: error.message
    });
  }
};

// @desc    Delete installment from ledger account
// @route   DELETE /api/ledger/:clientId/instalment/:instId
// @access  Private
exports.deleteInstalment = async (req, res) => {
  try {
    const { clientId, instId } = req.params;
    const ledger = await Ledger.findOne({ clientId });

    if (!ledger) {
      return res.status(404).json({
        success: false,
        message: 'Ledger account not found'
      });
    }

    ledger.instalments = ledger.instalments.filter(
      (inst) => String(inst.id) !== String(instId) && String(inst._id) !== String(instId)
    );

    await ledger.save();

    const obj = ledger.toObject();
    res.status(200).json({
      success: true,
      message: 'Instalment deleted successfully',
      data: { ...obj, id: String(obj._id) }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete installment',
      error: error.message
    });
  }
};
