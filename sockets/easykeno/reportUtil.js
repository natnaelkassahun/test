const AdminModel = require('../../models/adminModel');
const CashierreportModel = require('../../models/cashierreportModel');
const playerportModel = require('../../models/playerportModel')
const { getStartOfWeekAndToday,isExtendedDateInThisWeek } = require('./util');
function isTodayTuesday() {
    // Get today's date
    const today = new Date();
    
    // Return true only if today is Tuesday (2)
    return  [2,3,4,5,6].includes(today.getDay());
}

function extractDate(datetime) {
    const date = new Date(datetime);
    return date.toISOString().split('T')[0]; // Extract only the date part
}

function calculateDaysBetween(startDate, endDate) {
    // Parse the dates
    const start = new Date(startDate);
    const end = new Date(endDate);
    
    // Calculate the difference in milliseconds
    const differenceInMs = end - start;
    
    // Convert milliseconds to days
    const days = differenceInMs / (1000 * 60 * 60 * 24);
    
    return Math.floor(days);
}


const updateAgentLimit = async (company, agent) => {
    try {
        // Fetch admin data
        const adminData = await AdminModel.findOne({ username: agent });
        if (!adminData) {
            console.error(`Admin data not found for agent: ${agent}`);
            return; // Exit function if admin data not found
        }

        if (adminData.limit <= adminData.credit) {
            const isoString = adminData.ExtendDate.replace(" ", "T");
            const start = new Date(isoString);
            const end = new Date();

            //console.log(adminData.ExtendDate,adminData.ExtendDate.replace(" ", "T"),start,end)
            

            if (isNaN(start.getTime()) || isNaN(end.getTime())) {
                throw new Error("Invalid date format for ExtendDate or current date.");
            }

            const IsTodayTuesday = isTodayTuesday();
            if(adminData?.ReportType === "Weekly"){ 
              try {
                // Update status to "Inactive" if conditions are met
                if (!isExtendedDateInThisWeek(adminData.ExtendDate) && IsTodayTuesday) {
                    await AdminModel.updateOne(
                        { username: agent },
                        { $set: { status: "Inactive" } }
                    );
                }
              } catch (statusError) {
                console.error("Error updating admin status:", statusError);
                throw statusError; // Re-throw to propagate the error
              }
            }

            const startOfDay = new Date(start).setHours(0, 0, 0, 0);
            const endOfDay = new Date(end).setHours(0, 0, 0, 0);

            const dateFilter =
                  startOfDay === endOfDay
                  ? { createdAt: { $gte: new Date(startOfDay), $lt: new Date(startOfDay + 24 * 60 * 60 * 1000) } } // Entire day range
                  : { createdAt: { $gte: new Date(startOfDay), $lt: new Date(endOfDay) } };

            let result = [];
            let resultOnline = [];

            try {
                // Perform aggregation queries in parallel
                [result, resultOnline] = await Promise.all([
                    CashierreportModel.aggregate([
                        { $match: { company, agent, ...dateFilter } },
                        {
                            $group: {
                                _id: null,
                                sumPayout: { $sum: "$PayoutAmount" },
                                sumStake: { $sum: "$Stake" },
                            },
                        },
                    ]),
                    playerportModel.aggregate([
                        { $match: { company, agent, ...dateFilter } },
                        {
                            $group: {
                                _id: null,
                                sumPayoutOnline: { $sum: "$UnclaimedAmount" },
                                sumStakeOnline: { $sum: "$Stake" },
                            },
                        },
                    ]),
                ]);
                //console.log("test",result, resultOnline)
            } catch (aggregationError) {
                console.error("Error performing aggregation queries:", aggregationError);
                throw aggregationError;
            }

            let net = 0;
            let stake = 0;
            let limit = 0;
            const share = parseFloat(adminData.share.replace("%", "")) / 100;

            // Process result from CashierreportModel
            if (result.length > 0) {
                const { sumPayout, sumStake } = result[0];
                net += parseFloat(sumStake) - parseFloat(sumPayout);
                stake = sumStake;
                limit += parseFloat((parseFloat(sumStake) - parseFloat(sumPayout)) * share);
            }

            // Process result from playerportModel
            if (resultOnline.length > 0) {
                const { sumPayoutOnline, sumStakeOnline } = resultOnline[0];
                net += parseFloat(sumStakeOnline) - parseFloat(sumPayoutOnline);
                stake += sumStakeOnline;
                limit += parseFloat((parseFloat(sumStakeOnline) - parseFloat(sumPayoutOnline)) * share);
            }

            const idealNet = stake * 0.1;
            let bonus = net > idealNet ? net - idealNet : 0;

            let days = calculateDaysBetween(extractDate(adminData.ExtendDate), extractDate(new Date()));
            days = days || 1; // Ensure days is at least 1 to avoid division by zero
            const averageNet = parseInt(net / days, 10);
            //console.log("test",stake,averageNet,bonus,net,limit,result, resultOnline)
            try {
                // Update admin data with calculated values
                await AdminModel.updateOne(
                    { username: agent },
                    {
                        $set: {
                            KenoStake: stake,
                            KenoNet: averageNet,
                            YesterdayBonus: bonus,
                            Net: net,
                            limit: limit,
                        },
                    }
                );
            } catch (updateError) {
                console.error("Error updating admin data:", updateError);
                throw updateError;
            }
        } else {
            try {
                // Update admin status to "Inactive" if limit condition not met
                await AdminModel.updateOne(
                    { username: agent },
                    { $set: { status: "Inactive" } }
                );
            } catch (inactiveError) {
                console.error("Error updating admin status to 'Inactive':", inactiveError);
                throw inactiveError;
            }
        }
    } catch (error) {
        console.error("Error in updateAgentLimit:", error);
        throw error; // Re-throw error for higher-level handling
    }
};

module.exports = {
    updateAgentLimit,
};
