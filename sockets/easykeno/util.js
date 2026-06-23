const getDate = ()=>{
  const localNow = new Date();
  //let offset = localNow.getTimezoneOffset();
  //var globalNow = new Date( localNow.getTime() -  ( offset * 60000 ) );
  let m = localNow.getMonth()+1;
  let y = localNow.getFullYear();
  let d = localNow.getDate();
  
  let showDate = y + '-' + (m > 9 ? m : "0" + m) + "-" + (d> 9 ? d : "0" + d);
  //console.log(`localNow = ${localNow}`)
  //console.log(`globalNow = ${globalNow}`)
  return showDate;
}
const getTime = ()=>{
  const localNow = new Date();
  //let offset = localNow.getTimezoneOffset();
  //var globalNow = new Date( localNow.getTime() -  ( offset * 60000 ) );
  let hours = localNow.getHours() ;
  let minutes = localNow.getMinutes() ;
  let seconds = localNow.getSeconds();
  
  let showTime = (hours > 9 ? hours : "0" + hours) 
                         + ':' + (minutes > 9 ? minutes : "0" + minutes)
                         + ":" + (seconds > 9 ? seconds : "0" + seconds);
  return showTime;
 }

 const getYesterdayDate = () => {
  const localNow = new Date();
  
  // Subtract one day (24 hours) from the current date
  localNow.setDate(localNow.getDate() - 1);
  
  const m = localNow.getMonth() + 1;
  const y = localNow.getFullYear();
  const d = localNow.getDate();
  
  const showDate = y + '-' + (m > 9 ? m : "0" + m) + "-" + (d > 9 ? d : "0" + d);
  
  return showDate;
}

function updateAndSortFrequencyTable(existingTable, newElements) {
  // Create a map from the existing table for easy lookup and update
  const frequencyMap = new Map(existingTable);

  // Update the frequency map with new elements
  newElements.forEach(element => {
      if (frequencyMap.has(element)) {
          frequencyMap.set(element, frequencyMap.get(element) + 1);
      } else {
          frequencyMap.set(element, 1);
      }
  });

  // Convert the map back to an array and sort by the frequency (second element) in ascending order
  const updatedTable = Array.from(frequencyMap.entries());
  updatedTable.sort((a, b) => a[1] - b[1]);  // Sort by frequency, ascending

  return updatedTable;
}

const getStartOfWeekAndToday = () => {
  const today = new Date();

  // Array of weekdays with Sunday as the first day.
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // Get current day of the week (0 is Sunday, 1 is Monday, etc.)
  const dayOfWeek = today.getDay();

  // Calculate difference to get to the start of the week (Sunday)
  const diff = today.getDate() - dayOfWeek;

  // Create a new Date object representing the start of the week (Sunday)
  const startOfWeek = new Date(today.setDate(diff));

  // Format the startOfWeek date as YYYY-MM-DD
  const formattedStartOfWeek = startOfWeek.toISOString().slice(0, 10);

  // Get today's day name (e.g., "Monday", "Tuesday", etc.)
  const todayName = weekdays[dayOfWeek];

  // Return an array of [startOfWeek, todayName]
  return [formattedStartOfWeek, todayName];
};

function extendDateToTuesday(dateString) {
  // Parse the date string into a Date object
  let date = new Date(dateString);
  
  // Get the current day (0 = Sunday, 6 = Saturday)
  let currentDay = date.getDay();
  
  // Calculate days to next Tuesday (2 = Tuesday)
  let daysToAdd = (2 - currentDay + 7) % 7;
  daysToAdd = daysToAdd === 0 ? 7 : daysToAdd; // If today is Tuesday, go to next Tuesday
  
  // Add the calculated days to the date
  date.setDate(date.getDate() + daysToAdd);
  
  // Format the result to include the time
  let formattedDate = date.toISOString().replace('T', ' ').substring(0, 19);
  
  return {
      extendedDate: formattedDate,
      numberOfDays: daysToAdd
  };
}

function isExtendedDateInThisWeek(extendedDateStr) {
  // Get today's date
  const today = new Date();
  
  // Find the start of this week (Sunday)
  const startOfWeek = new Date(today);
  startOfWeek.setDate(today.getDate() - today.getDay()); // Adjust to Sunday
  
  // Find the end of this week (Saturday)
  const endOfWeek = new Date(startOfWeek);
  endOfWeek.setDate(startOfWeek.getDate() + 6); // Adjust to Saturday
  
  // Parse the extended date
  const extendedDate = new Date(extendedDateStr);
  
  // Check if the extended date is within this week
  return extendedDate >= startOfWeek && extendedDate <= endOfWeek;
}

function isString(value) {
  return typeof value === 'string';
}
function analyzeNumbers(numbers) {
  let countLessThanOrEqual40 = 0;
  let countGreaterThan40 = 0;

  // Loop through each number in the array to count them based on the criteria
  numbers.forEach(number => {
      if (number <= 40) {
          countLessThanOrEqual40++;
      } else if (number > 40) {
          countGreaterThan40++;
      }
  });

  // Compare the counts to determine the result
  if (countLessThanOrEqual40 > countGreaterThan40) {
      return 'HEADS';
  } else if (countGreaterThan40 > countLessThanOrEqual40) {
      return 'TAILS';
  } else {
      return 'EVENS';
  }
}

 module.exports = {
  analyzeNumbers,
  isString,
  getDate,
  getTime,    
  getYesterdayDate,
  updateAndSortFrequencyTable,
  getStartOfWeekAndToday,
  extendDateToTuesday,
  isExtendedDateInThisWeek
}
