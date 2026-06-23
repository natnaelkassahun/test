const EventModel = require('../models/eventModel');
const {getDate,getTime} = require('../util/util');
const { format } = require('date-fns');
const getEventsList = async (req, res) => {
    try {
        
        const filters = JSON.parse(req.query.filters);

        // Helper function to construct filter array
        const constructFilterArray = (agent, filters) => {
            const filterArray = [{ "agent": agent }];
            let hasDate = false;
            let hasGameType = false;
            let hasDraw = false;

            filters.forEach(({ id, value }) => {
                if (id === "draw") {
                    filterArray.push({ "draw": value });
                    hasDraw = true;
                }
                if (id === "date") {
                    const formattedDate = format(new Date(value).toLocaleString(), 'yyyy-MM-dd');
                    filterArray.push({ "date": formattedDate });
                    hasDate = true;
                }
            });

            if (!hasDraw) filterArray.push({ "draw": "0000" });
            if (!hasDate) filterArray.push({ "date": getDate() });

            return filterArray;
        };

        const mainFilterArray = constructFilterArray(req.query.agent, filters);
        const noTicketFilterArray = constructFilterArray("NoTicket", filters);

        if (filters.length > 0) {
            const events = await EventModel.find({ $and: mainFilterArray });
            const resultArray = events.length > 0 ? mainFilterArray : noTicketFilterArray;

            const finalEvents = await EventModel.find({ $and: resultArray });
            res.status(201).send({ events: finalEvents, count: 1 });
        } else {
            res.status(201).send({ events: [], count: 0 });
        }
    } catch (error) {
        res.status(404).send({ error: "Fetching Error" });
    }
};

module.exports = {
    getEventsList
 }