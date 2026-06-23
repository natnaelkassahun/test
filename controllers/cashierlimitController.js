const cashierlimitModel = require('../models/cashierlimitModel');

 /* POST : http://localhost:5001/api/addBetslip */
/* {
  "err": "false",
  "errText": "በተሳካ ሁነታ ትወራርደዋል።",
  "gameStartsOn": "Keno 2024-01-01 09:42 #5325",
  "id": "5325",
  "on": "2024/01/01 21:40:57",
  "by": "Sarbets.cashier01",
  "agent": "Sarbets",
  "TotalStake": 10,
  "toWinMax": "350.00",
  "toWinMin": "30.00",
  "code": "11704134457759",
  "company": "bcgames",
  "user": [
    {
      "stake": 10,
      "selection": [
        9,
        10,
        19
      ],
      "odd": 35
    }
  ]
}

 */

const addCashierlimit= async (req, res, next) => {
      try{
          const {agent,casher,game,type,time,date,gameID,data} = req.body;
          const setBetslip = new Promise((resolve,reject)=>{
          const  ticket = new TicketModel({
                 gameID: gameID,
                 game: game,
                 type: type,
                 shop: agent,
                 placedBy: `${agent}.${casher}`,
                 placedOn: `${date} ${time}`,
                 canceledBy: "",
                 redeemedBy: "",
                 data: data
          });
         //return save result as response
         ticket.save()
         .then(result => res.status(201).send({id:result._id}))
         .catch(error=>{
            return res.status(500).send({
                error: "Enable to save "
            })
        })
         }).catch((error)=>{
            return res.status(500).send({error})
        })
      }catch(error){
          return res.status(404).send({error: "Authentication Error"})
      }
  }

  /* PUT : http://localhost:5001/api/updateTicket */
const updateTicket = async (req, res) => {
  try {
      //const id = req.query.id;
      //const {userId} = req.user;
      if(true){
          const {ticketId,type,redeemedBy} = req.body;
          TicketModel.findOneAndUpdate({_id: ticketId},{type: type,redeemedBy:redeemedBy})
          .then((user)=>{
              if(user)
                 return res.status(201).send({msg: user})
              else
                 return res.status(404).send({error: "User Not Found... !"});
          }).catch((error)=>{
              throw error;
          })
          //TicketModel.updateMany({}, { $set: {"bet": 0} })
      }else{
          return res.status(404).send({error: "User Not Found... !"});
      }
  } catch (error) {
      return res.status(404).send({error});
  }
}


module.exports = {
  updateTicket
 }